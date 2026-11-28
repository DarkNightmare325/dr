/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react';
import permissionRegistry from '../../shared/permission-registry.json';
import permissionPolicy from '../../shared/permission-policy.json';
import {
  ClinicIdentity,
  User,
  Permission,
  Patient,
  PatientReferralLetter,
  Appointment,
  TreatmentRecord,
  PaymentRecord,
  InstallmentPlan,
  InstallmentItem,
  InsuranceCompany,
  TariffItem,
  InsuranceClaim,
  ExpenseRecord,
  Staff,
  StaffShift,
  DoctorCommissionPayment,
  DoctorPayrollPayment,
  InsuranceReceiptRecord,
  InventoryItem,
  InventoryTransaction,
  ConfigurableOption,
  FeatureFlag,
  AuditLog,
  WorkDay,
  ToothNumberDisplay,
} from '../types';
import { normalizePersianText, toEnglishDigits, isValidIranianNationalId, getCurrentJalaliDate, getCurrentTehranTime, millisecondsUntilNextCalendarDay, hashPassword, verifyPassword, needsPasswordRehash, jalaliToGregorian } from '../utils/jalali';
import { validatePasswordChange } from '../utils/passwordPolicy';
import { getNextPatientFileNumber } from '../utils/financialValidation';
import { getWorkDayForCurrentDate, isWorkDayOpenForDate } from '../utils/workDay';
import { createRecordId } from '../utils/ids';
import { decryptClinicBackup, encryptClinicBackup, parseClinicBackup } from '../utils/backup';
import { canTransitionAppointmentStatus, findAppointmentConflict, prepareAppointmentCancellation, validateAppointmentSlot } from '../utils/appointmentConflict';
import { normalizeJalaliDateKey, validateExpenseAmounts, validateInstallmentPlanAmounts, validateInstallmentDownpayment, validatePaymentAmounts, validateTariffAmounts, validateTreatmentAmounts, isValidFdiToothNumber, isValidJalaliDate, isDuplicateSubmission, matchesConfiguredPaymentMethod } from '../utils/financialValidation';
import { filterInventoryTransactions, hasDuplicateInventoryName } from '../utils/inventoryManagement';
import { validatePatientRequiredFields } from '../utils/patientValidation';
import { canAccessPatientRecords, hasPermission, canAssignPermission, normalizePermissionTreeSelection, hasCompletePermissionTreeSelection, canViewHiddenTreatments, canManageHiddenTreatments, canManageInstallments, canRecordInstallmentPayment, canViewAllInstallments, redactInstallmentPlanForRestrictedPayment, filterPatientUpdatesByPermission, filterPatientCreationFieldsByPermission, canManageClinicBackup, sanitizeUserForClient, redactPatientForPermission, exposeRecordsToClient, redactTreatmentForPermission, redactStaffForPermission, canReadStaffCollection, filterStaffListForPermission, canReadPayrollShiftData, redactShiftForPayroll, projectPaymentRecordsForPermission, projectAppointmentsForPermission, canViewInsuranceWorklist, canViewInsuranceReceipts, filterClinicActivityForUser } from '../utils/authorization';
import { applyReferralInsuranceCap, calculateCommissionAccrual, calculateInsuranceSettlement, DEFAULT_DOCTOR_COMMISSION_RATE, getClaimInsuranceOutstanding, getInsuranceCommissionBase, getPatientCommissionBase, getReferralInsuranceUsage, sumSafeIntegerAmounts } from '../utils/financialCalculations';
import { applyBaseDataPackage, createBaseDataPackage, parseBaseDataPackage, type BaseDataImportMode } from '../utils/baseDataPackage';

const ROLE_RESTRICTED_PERMISSION_IDS = (permissionPolicy as { roleRestricted?: Record<string, string[]> }).roleRestricted || {};
const permissionAllowedForRole = (permission: string, role: string) => {
  const roles = ROLE_RESTRICTED_PERMISSION_IDS[permission];
  return !Array.isArray(roles) || roles.includes(role);
};
const CURRENT_PERMISSION_SCHEMA_VERSION = permissionRegistry.permissionSchemaVersion;
import {
  INITIAL_CLINIC_IDENTITY,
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
} from '../data/initialData';

interface DeviceSecurityStatus {
  locked: boolean;
  attemptsRemaining: number;
  lockReason?: string | null;
  message?: string | null;
  supportRequest?: {
    version: number;
    challengeId: string;
    deviceFingerprint: string;
    reason: string;
    createdAt: string;
    backupStatus?: { created: boolean; reason: string | null; fileCount: number | null } | null;
  } | null;
}

type AuthBootstrapStatus = 'checking' | 'login' | 'first-run' | 'recovery';

interface StorageOperationIssue {
  keys: string[];
  code: 'WRITE_REJECTED' | 'STORAGE_UNAVAILABLE';
  message: string;
}

interface ClinicContextType {
  securityStatus: DeviceSecurityStatus | null;
  authBootstrapStatus: AuthBootstrapStatus;
  authBootstrapMessage: string | null;
  recoveryEnrollmentRequired: boolean | null;
  getPendingRecoveryCode: () => Promise<{ code: string; exported: boolean }>;
  exportRecoveryFile: () => Promise<{ success: boolean; canceled?: boolean; path?: string; message?: string }>;
  confirmRecoveryCode: (code: string) => Promise<{ success: boolean; message: string }>;
  startClinicRecoveryCodeRotation: (currentCode: string) => Promise<{ success: boolean; message: string }>;
  exportClinicTransferPackage: () => Promise<{ success: boolean; canceled?: boolean; message?: string }>;
  importClinicTransferPackage: (recoveryCode: string) => Promise<{ success: boolean; canceled?: boolean; message?: string }>;
  recoverManagerPassword: (input: { username: string; recoveryCode: string; newPassword: string; confirmPassword: string }) => Promise<{ success: boolean; message: string }>;
  exportManagerRecoverySupportRequest: () => Promise<{ success: boolean; canceled?: boolean; path?: string; message?: string }>;
  recoverManagerPasswordWithSupport: (input: { username: string; newPassword: string; confirmPassword: string }) => Promise<{ success: boolean; message: string }>;
  // Authentication & Session (Section 13.3)
  currentUser: User | null;
  storageWarning: string | null;
  storageRecoveryMessage: string | null;
  storageOperationError: StorageOperationIssue | null;
  dismissStorageWarning: () => void;
  login: (username: string, password: string) => Promise<boolean>;
  changeOwnPassword: (currentPassword: string, newPassword: string, confirmPassword: string) => Promise<{ success: boolean; message: string }>;
  logout: () => void;
  users: User[];
  hasExistingUsers: boolean;
  initializeFirstManager: (data: { username: string; fullName: string; password: string }) => Promise<{ success: boolean; message?: string }>;
  addUser: (userData: Omit<User, 'id' | 'passwordHash'> & { password: string }) => Promise<Omit<User, 'passwordHash'> | null>;
  updateUser: (userId: string, updates: Pick<User, 'isActive'>) => boolean;
  updateOwnToothNumberDisplay: (display: ToothNumberDisplay) => boolean;
  resetUserPassword: (userId: string, newPassword: string) => Promise<boolean>;
  updateUserPermissions: (userId: string, permissions: User['permissions']) => boolean;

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
  activeReferralLetterId: string | null;
  setActiveReferralLetterId: (referralLetterId: string | null) => void;
  searchPatient: (query: string) => { found: boolean; patient?: Patient; error?: string };
  searchPatients: (query: string) => { found: boolean; patients: Patient[]; error?: string };
  queryPatients: (options?: { query?: string; limit?: number; offset?: number; includeInactive?: boolean }) => Promise<{ records: Patient[]; total: number; hasMore: boolean }>;
  getPatientOrganizationOptions: (limit?: number) => Promise<string[]>;
  getPatientByFileNumber: (fileNumber: number) => Patient | null;
  getPatientById: (id: string) => Patient | null;
  addPatient: (patientData: Omit<Patient, 'id' | 'fileNumber' | 'registrationDateJalali' | 'lastVisitJalali' | 'balance' | 'isActive'>) => Patient | null;
  updatePatient: (patientId: string, updates: Partial<Patient>) => boolean;

  // Appointments (Section 4.4, 14.3, 14.5)
  appointments: Appointment[];
  queryAppointments: (request: {
    dateStart: string; dateEnd: string; fileNumber?: number; doctorId?: string; excludeNonActionable?: boolean; limit?: number; offset?: number;
  }) => Promise<{ records: Appointment[]; total: number; hasMore: boolean }>;
  getAppointmentCountsByDate: (request: { dateStart: string; dateEnd: string }) => Promise<Array<{ dateJalali: string; count: number }>>;
  addAppointment: (apt: Omit<Appointment, 'id' | 'createdAtJalali' | 'createdBy'>) => { success: boolean; conflictMessage?: string; appointment?: Appointment };
  updateAppointment: (id: string, updates: Partial<Appointment>) => { success: boolean; conflictMessage?: string };
  cancelAppointment: (id: string, reason: string) => boolean;
  deleteAppointment: (id: string) => boolean;

  // Treatments & Dental Chart (Section 4.5, 4.6, 14.1)
  treatments: TreatmentRecord[];
  getLatestTreatments: () => Promise<TreatmentRecord[]>;
  queryTreatments: (options?: { fileNumber?: number; dateStart?: string; dateEnd?: string; doctorId?: string; limit?: number; offset?: number }) => Promise<{ records: TreatmentRecord[]; total: number; hasMore: boolean }>;

  getPatientTreatments: (fileNumber: number, options?: { limit?: number; offset?: number }) => Promise<{ records: TreatmentRecord[]; total: number; hasMore: boolean }>;
  getPatientTreatmentOverview: (fileNumber: number, insurerId?: string | null, referralLetter?: PatientReferralLetter | null) => Promise<{
    toothNumbers: number[];
    referralInsuranceUsage: number | null;
  }>;

  addTreatment: (treatment: Omit<TreatmentRecord, 'id' | 'createdAtJalali' | 'createdBy'>) => TreatmentRecord | null;
  waitForTreatmentPersistence: (treatmentId: string) => Promise<boolean>;
  updateTreatment: (treatmentId: string, updates: Partial<Pick<TreatmentRecord, 'doctorId' | 'assistantId' | 'serviceCode' | 'serviceName' | 'toothNumber' | 'dateJalali' | 'time' | 'grossAmount' | 'discount' | 'discountReason' | 'notes' | 'isHiddenFromReception' | 'isInsuranceOnly'>>) => boolean;
  deleteTreatment: (treatmentId: string) => boolean;

  // Payments & Installments (Section 4.7, 14.6, 14.7)
  payments: PaymentRecord[];
  getLatestPayments: () => Promise<PaymentRecord[]>;
  getPaymentSummary: () => Promise<{ recordCount: number; netRevenue: number }>;
  getEmployeeDiscountTotals: (request: { monthStart: string; monthEnd: string }) => Promise<Array<{ employeeId: string; month: string; recordCount: number; discountTotal: number; salaryDeductionTotal: number }>>;
  getDoctorPayrollMonthlyTotals: (doctorId: string, request: { dateStart: string; dateEnd: string }) => Promise<Array<{ month: string; freeBase: number; freeDiscount: number; franchiseBase: number; franchiseDiscount: number; insuranceServiceBase: number; insuranceServiceDiscount: number; insuranceReceiptBase: number; insuranceWriteOff: number }>>;
  getDoctorReportSummary: (request: { doctorId: string; dateStart: string; dateEnd: string }) => Promise<{
    recordCount: number; grossTotal: number; discountTotal: number; insuranceShareTotal: number;
    patientShareTotal: number; commissionBase: number; doctorPaymentDiscount: number;
  }>;
  queryReportDebtors: (request?: { limit?: number; offset?: number }) => Promise<{
    records: Patient[]; total: number; balanceTotal: number; hasMore: boolean;
  }>;
  queryPatientReferralsByInsurer: (request: { insurerId: string; limit?: number; offset?: number }) => Promise<{
    records: Array<{ patient: Pick<Patient, 'id' | 'fileNumber' | 'firstName' | 'lastName'>; letter: PatientReferralLetter }>;
    total: number;
    hasMore: boolean;
  }>;
  queryReportAppointments: (options: { dateStart: string; dateEnd: string; limit?: number; offset?: number }) => Promise<{ records: Appointment[]; total: number; hasMore: boolean }>;
  queryReportExpenses: (options: { dateStart: string; dateEnd: string; limit?: number; offset?: number }) => Promise<{ records: ExpenseRecord[]; total: number; hasMore: boolean }>;
  queryExpenses: (options?: { dateStart?: string; dateEnd?: string; category?: string; limit?: number; offset?: number; sort?: 'asc' | 'desc' }) => Promise<{ records: ExpenseRecord[]; total: number; hasMore: boolean }>;
  getExpenseAccountingSummary: () => Promise<{ recordCount: number; totalAmount: number }>;
  queryInsuranceReceipts: (options?: { dateStart?: string; dateEnd?: string; claimId?: string; insurerId?: string; limit?: number; offset?: number; sort?: 'asc' | 'desc' }) => Promise<{ records: InsuranceReceiptRecord[]; total: number; hasMore: boolean }>;
  getInsuranceClaimAccountingSummary: () => Promise<{
    totalReceived: number;
    totalOutstanding: number;
    activeOutstanding: number;
    closedOutstanding: number;
    receiptTotalsByClaim: Array<{ claimId: string; received: number }>;
  }>;
  getInsuranceReceiptTotalByClaim: (claimId: string) => number | null;
  queryReportInsuranceReceipts: (options: { dateStart: string; dateEnd: string; limit?: number; offset?: number }) => Promise<{ records: InsuranceReceiptRecord[]; total: number; hasMore: boolean }>;
  getReportRangeSummary: (request: { rangeStart: string; rangeEnd: string }) => Promise<{
    appointmentCount: number;
    treatmentCount: number;
    paymentCount: number;
    realPaymentCount: number;
    discountPaymentCount: number;
    insuranceReceiptCount: number;
    treatmentGross: number;
    treatmentPatientShare: number;
    treatmentInsuranceShare: number;
    treatmentDiscount: number;
    paymentDiscount: number;
    paymentCash: number;
    paymentCard: number;
    insuranceReceived: number;
    expensesTotal: number;
  }>;
  getDashboardFinancialSummary: (request: { todayJalali: string; monthStart: string; monthEnd: string }) => Promise<{
    todayIncome: number;
    todayDebt: number;
    monthIncomeTotal: number;
    monthExpenseTotal: number;
    monthNetTotal: number;
    monthPeriodFinancials: Array<{ startDay: number; endDay: number; income: number; expense: number }>;
  }>;
  queryPayments: (options?: { fileNumber?: number; dateStart?: string; dateEnd?: string; discountEmployeeId?: string; discountDoctorId?: string; discountCategory?: string; installmentPaymentKind?: string; installmentPlanId?: string; installmentId?: string; limit?: number; offset?: number }) => Promise<{ records: PaymentRecord[]; total: number; hasMore: boolean }>;
  getPatientPayments: (fileNumber: number, options?: { limit?: number; offset?: number }) => Promise<{ records: PaymentRecord[]; total: number; hasMore: boolean }>;
  getClaimTreatments: (claimIds: string[]) => Promise<TreatmentRecord[]>;
  addPayment: (payment: Omit<PaymentRecord, 'id' | 'receiptNumber' | 'createdBy'>) => PaymentRecord | null;
  updatePayment: (paymentId: string, updates: Pick<PaymentRecord, 'grossAmount' | 'netAmount' | 'cashAmount' | 'cardAmount' | 'paymentMethod' | 'trackingNumber' | 'dateJalali' | 'time' | 'notes'>) => boolean;
  deletePayment: (paymentId: string) => boolean;
  setEmployeeDiscountDeduction: (paymentId: string, deductFromSalary: boolean) => boolean;
  installmentPlans: InstallmentPlan[];
  organizationInstallmentDues: { organizationName: string; dueDateJalali: string; patientCount: number; installmentCount: number; totalDue: number; items: { planId: string; installmentId: string; fileNumber: number; patientName: string; patientNationalId?: string; patientPhone?: string; dueDateJalali: string; installmentIndex: number; amount: number; paidAmount: number; remaining: number }[] }[];
  addInstallmentPlan: (plan: Omit<InstallmentPlan, 'id' | 'planNumber' | 'createdAtJalali' | 'createdBy'>) => InstallmentPlan | null;
  createInstallmentPlanWithDownpayment: (plan: Omit<InstallmentPlan, 'id' | 'planNumber' | 'createdAtJalali' | 'createdBy'>, downpaymentPayment: Omit<PaymentRecord, 'id' | 'receiptNumber' | 'createdBy'> | null) => { plan: InstallmentPlan; receipt: PaymentRecord | null } | null;
  payInstallment: (planId: string, installmentId: string, amount: number, method?: 'cash' | 'card', paymentChannel?: string, trackingNumber?: string, onReceipt?: (receipt: PaymentRecord) => void) => boolean;
  voidInstallmentPlan: (planId: string) => boolean;

  // Insurance & Tariffs (Section 4.8, 14.9, 14.12)
  insurers: InsuranceCompany[];
  tariffs: TariffItem[];
  claims: InsuranceClaim[];
  insuranceReceipts: InsuranceReceiptRecord[];
  addInsuranceCompany: (insurer: Omit<InsuranceCompany, 'id'>) => boolean;
  updateInsuranceCompany: (id: string, updates: Partial<InsuranceCompany>) => boolean;
  addTariff: (tariff: Omit<TariffItem, 'id'>) => boolean;
  updateTariff: (id: string, updates: Partial<TariffItem>) => boolean;
  deactivateTariff: (id: string) => boolean;
  updateClaimDecision: (claimId: string, decision: 'transfer_to_patient' | 'discount' | 'remain_receivable', notes?: string) => boolean;
  updateClaimAmounts: (claimId: string, acceptedAmount: number, rejectedAmount: number) => boolean;
  updateClaimReview: (claimId: string, acceptedAmount: number, rejectedAmount: number, decision: 'transfer_to_patient' | 'discount' | 'remain_receivable', notes?: string, receipt?: { amount: number; dateJalali: string; method: string; trackingNumber?: string; note?: string }) => boolean;
  closeInsuranceClaim: (claimId: string) => boolean;
  updateClaimPhotos: (claimId: string, updates: { preOpPhotoReceived?: boolean; postOpPhotoReceived?: boolean; cbctPhotoReceived?: boolean }) => void;
  updateReferralLetterMaterials: (patientId: string, referralLetterId: string, updates: { preOpPhotoReceived?: boolean; postOpPhotoReceived?: boolean; cbctPhotoReceived?: boolean }) => boolean;
  submitClaimBatch: (claimIds: string[], batchNo: string) => boolean;

  // Accounting & Expenses (Section 4.9)
  expenses: ExpenseRecord[];
  addExpense: (expense: Omit<ExpenseRecord, 'id' | 'createdBy'>) => ExpenseRecord | null;

  // Staff & Shifts (Section 4.10, 14.13)
  staffList: Staff[];
  shifts: StaffShift[];
  addStaff: (staff: Omit<Staff, 'id'>) => Staff | null;
  updateStaff: (id: string, updates: Partial<Staff>) => boolean;
  addPayrollAdjustment: (staffId: string, adjustment: Omit<import('../types').StaffPayrollAdjustment, 'id' | 'createdBy'>) => boolean;
  addStaffPayrollPayment: (staffId: string, periodKey: string, amount: number, method: string, note?: string) => boolean;
  setPayrollAdjustmentDeduction: (staffId: string, adjustmentId: string, deductFromSalary: boolean) => boolean;
  addShift: (shift: Omit<StaffShift, 'id' | 'createdBy'>) => StaffShift | null;
  updateShiftPresence: (id: string, presence: StaffShift['presence']) => void;
  updateShiftDate: (id: string, dateJalali: string) => boolean;
  doctorCommissionPayments: DoctorCommissionPayment[];
  doctorPayrollPayments: DoctorPayrollPayment[];
  addDoctorPayrollPayment: (doctorId: string, periodKey: string, allocations: DoctorPayrollPayment['allocations'], method: string, purpose: string) => boolean;
  addDoctorCommissionPayment: (doctorId: string, periodType: DoctorCommissionPayment['periodType'], periodKey: string, amount: number, method: string, note?: string) => boolean;

  // Inventory (Section 4.11)
  inventory: InventoryItem[];
  inventoryTransactions: InventoryTransaction[];
  queryInventoryTransactions: (request?: { query?: string; type?: 'all' | 'in' | 'out'; sort?: 'newest' | 'oldest'; limit?: number; cursor?: number | null }) => Promise<{ records: InventoryTransaction[]; total: number; nextCursor: number | null; hasMore: boolean }>;
  addInventoryItem: (item: Omit<InventoryItem, 'id' | 'status'>) => boolean;
  updateInventoryItem: (id: string, updates: Pick<InventoryItem, 'name' | 'category' | 'categoryLabel' | 'alertThreshold' | 'unit'>) => boolean;
  deactivateInventoryItem: (id: string) => boolean;
  recordStockMovement: (itemId: string, type: 'in' | 'out', quantity: number, description: string) => boolean;

  // Configurable Options (Section 13.1, 13.2)
  configurableOptions: ConfigurableOption[];
  getOptionsFor: (categoryKey: ConfigurableOption['categoryKey']) => ConfigurableOption[];
  addConfigurableOption: (categoryKey: ConfigurableOption['categoryKey'], label: string) => boolean;
  updateConfigurableOption: (id: string, label: string, isActive: boolean) => boolean;

  // Feature Flags & Lock Management (Section 13.4)
  featureFlags: FeatureFlag[];
  isFeatureLocked: (featureKey: string) => boolean;
  toggleFeatureLock: (featureKey: string, reason: string) => void;

  // Audit Logs (Section 4.15)
  auditLogs: AuditLog[];
  queryAuditLogs: (request?: { limit?: number; cursor?: number | null }) => Promise<{ records: AuditLog[]; total: number; nextCursor: number | null; hasMore: boolean }>;
  logAuditEvent: (module: string, action: string, details?: string, target?: string, outcome?: 'success' | 'failure', reason?: string) => void;

  // WorkDay Management (Section 4.16)
  workDay: WorkDay;
  closeWorkDay: () => boolean;
  reopenWorkDay: (reason: string) => boolean;

  // Backup & Restore (Section 8)
  exportBaseDataPackage: () => string;
  importBaseDataPackage: (raw: string, mode: BaseDataImportMode) => { success: boolean; error?: string; summary?: { insurers: number; tariffs: number; options: number } };
  exportBackup: (password: string) => Promise<string>;
  restoreBackup: (backupJson: string, password?: string, manager?: { username: string; password: string }) => Promise<boolean>;
}

const ClinicContext = createContext<ClinicContextType | undefined>(undefined);

let initialStorageReadError: string | null = null;
let initialStorageReadMessage: string | null = null;
const LEGACY_STORAGE_KEYS = [
  'users', 'identity', 'patients', 'appointments', 'treatments', 'payments',
  'installment_plans', 'insurers', 'tariffs', 'claims', 'insurance_receipts', 'expenses', 'staff',
  'shifts', 'doctor_commission_payments', 'doctor_payroll_payments', 'inventory', 'inventory_tx', 'options', 'features', 'audit', 'workday',
];

let hasStorageReadFailure = false;
let hasStorageWriteFailure = false;
let firstManagerInitializationInProgress = false;
// Keep document sequences monotonic even across rapid updates before React rerenders.
let lastReceiptNumber = 5000;
let lastInstallmentPlanNumber = 200;

declare global {
  interface Window {
    clinicAuth?: {
      status: () => Promise<{
        hasUsers: boolean;
        hasClinicData: boolean;
        requiresFirstRun: boolean;
        securityStatus?: DeviceSecurityStatus | null;
      }>;
      securityStatus: () => DeviceSecurityStatus;
      unlockDevice: (token: unknown) => Promise<{ ok: boolean }>;
    };
    clinicBranding?: {
      getIdentity: () => Partial<ClinicIdentity> | null;
    };
    clinicStorage?: {
      getItem: (key: string) => string | null;
      getAppointmentByIdSync: (id: string) => Appointment | null;
      getAppointmentsForDoctorDateSync: (request: { dateJalali: string; doctorId: string }) => Appointment[];
      queryAppointments: (request: {
        dateStart: string; dateEnd: string; fileNumber?: number; doctorId?: string; excludeNonActionable?: boolean; limit?: number; offset?: number;
      }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getAppointmentCountsByDate: (request: { dateStart: string; dateEnd: string }) => Promise<Array<{ dateJalali: string; count: number }>>;
      queryPatients: (options?: { query?: string; limit?: number; offset?: number; includeInactive?: boolean }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      queryAuditLogs: (request?: { limit?: number; cursor?: number | null }) => Promise<{ value: string; total: number; nextCursor: number | null; hasMore: boolean }>;
      queryInventoryTransactions: (request?: { query?: string; type?: 'all' | 'in' | 'out'; sort?: 'newest' | 'oldest'; limit?: number; cursor?: number | null }) => Promise<{ value: string; total: number; nextCursor: number | null; hasMore: boolean }>;
      getPatientOrganizationOptions: (request?: { limit?: number }) => Promise<{ value: string; hasMore: boolean }>;
      getPatientByFileNumberSync: (fileNumber: number) => Patient | null;
      getPatientByIdSync: (id: string) => Patient | null;
      getPatientCreationMetadataSync: (nationalId: string, excludeRecordId?: string | null) => { duplicateNationalId: boolean; nextFileNumber: number };
      getLatestTreatments: () => Promise<string>;
      getLatestPayments: () => Promise<string>;
      getPaymentSummary: () => Promise<{ recordCount: number; netRevenue: number }>;
      getEmployeeDiscountTotals: (request: { monthStart: string; monthEnd: string }) => Promise<Array<{ employeeId: string; month: string; recordCount: number; discountTotal: number; salaryDeductionTotal: number }>>;
      getDoctorPayrollMonthlyTotals: (request: { doctorId: string; dateStart: string; dateEnd: string }) => Promise<Array<{
        month: string; freeBase: number; freeDiscount: number; franchiseBase: number; franchiseDiscount: number;
        insuranceServiceBase: number; insuranceServiceDiscount: number; insuranceReceiptBase: number; insuranceWriteOff: number;
      }>>;
      getDoctorReportSummary: (request: { doctorId: string; dateStart: string; dateEnd: string }) => Promise<{
    recordCount: number; grossTotal: number; discountTotal: number; insuranceShareTotal: number;
    patientShareTotal: number; commissionBase: number; doctorPaymentDiscount: number;
  }>;
      queryReportDebtors: (request?: { limit?: number; offset?: number }) => Promise<{
        value: string; total: number; balanceTotal: number; hasMore: boolean;
      }>;
      queryPatientReferralsByInsurer: (request: { insurerId: string; limit?: number; offset?: number }) => Promise<{
        value: string; total: number; hasMore: boolean;
      }>;
      queryReportAppointments: (request: { dateStart: string; dateEnd: string; limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getExistingExpenseIds: (ids: string[]) => Promise<string[]>;
      queryExpenses: (request?: { dateStart?: string; dateEnd?: string; category?: string; limit?: number; offset?: number; sort?: 'asc' | 'desc' }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getExpenseAccountingSummary: () => Promise<{ recordCount: number; totalAmount: number }>;
      queryReportExpenses: (request: { dateStart: string; dateEnd: string; limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      queryInsuranceReceipts: (request?: { dateStart?: string; dateEnd?: string; claimId?: string; insurerId?: string; limit?: number; offset?: number; sort?: 'asc' | 'desc' }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getInsuranceClaimAccountingSummary: () => Promise<{
    totalReceived: number;
    totalOutstanding: number;
    activeOutstanding: number;
    closedOutstanding: number;
    receiptTotalsByClaim: Array<{ claimId: string; received: number }>;
  }>;
      getInsuranceReceiptTotalByClaimSync: (claimId: string) => number;
      queryReportInsuranceReceipts: (request: { dateStart: string; dateEnd: string; limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
  getReportRangeSummary: (request: { rangeStart: string; rangeEnd: string }) => Promise<{
    appointmentCount: number;
    treatmentCount: number;
    paymentCount: number;
    realPaymentCount: number;
    discountPaymentCount: number;
    insuranceReceiptCount: number;
    treatmentGross: number;
    treatmentPatientShare: number;
    treatmentInsuranceShare: number;
    treatmentDiscount: number;
    paymentDiscount: number;
    paymentCash: number;
    paymentCard: number;
    insuranceReceived: number;
    expensesTotal: number;
  }>;
  getDashboardFinancialSummary: (request: { todayJalali: string; monthStart: string; monthEnd: string }) => Promise<{
    todayIncome: number;
    todayDebt: number;
    monthIncomeTotal: number;
    monthExpenseTotal: number;
    monthNetTotal: number;
    monthPeriodFinancials: Array<{ startDay: number; endDay: number; income: number; expense: number }>;
  }>;
      queryTreatments: (options?: { fileNumber?: number; dateStart?: string; dateEnd?: string; doctorId?: string; limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      queryPayments: (options?: { fileNumber?: number; dateStart?: string; dateEnd?: string; discountEmployeeId?: string; discountDoctorId?: string; discountCategory?: string; installmentPaymentKind?: string; installmentPlanId?: string; installmentId?: string; limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getPatientTreatments: (fileNumber: number, options?: { limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getPatientTreatmentOverview: (request: { fileNumber: number; insurerId?: string | null; referralLetter?: PatientReferralLetter | null }) => Promise<{
    toothNumbers: number[];
    referralInsuranceUsage: number | null;
  }>;
      getPatientPayments: (fileNumber: number, options?: { limit?: number; offset?: number }) => Promise<{ value: string; total: number; hasMore: boolean }>;
      getClaimTreatments: (claimIds: string[]) => Promise<string>;
      getActivityRecordSync: (key: 'treatments' | 'payments', id: string) => TreatmentRecord | PaymentRecord | null;
      getMaximumReceiptNumberSync: () => number;
      getDailyActivitySummarySync: (dateJalali: string) => { appointmentsCount: number; paymentCount: number; cashCollected: number; posCollected: number; paymentRevenue: number; treatmentsCount: number; insuranceCollected: number; expensesTotal: number; inventoryChanges: number };
      getDoctorPatientCommissionTotalsSync: (doctorId: string, month: string) => { commissionBase: number; doctorDiscountTotal: number };
      hasTreatmentUsingTariffSync: (tariff: unknown) => boolean;
      getClaimTreatmentSync: (claimId: string) => TreatmentRecord | null;
      getInstallmentPlansForPatient: (fileNumber: number) => Promise<string>;
      clearInstallmentSelection: () => Promise<void>;
      setItem: (key: string, value: string) => void;
      setOwnToothNumberDisplay: (display: ToothNumberDisplay) => void;
      setMany: (values: Record<string, unknown>) => Promise<{ installmentPlanNumbers?: Array<{ id: string; planNumber: number }> }>;
      replaceAll: (values: Record<string, unknown>) => Promise<void>;
      createBackup: (request: { backupJson: string; password: string }) => Promise<string>;
      restoreBackup: (request: { backupJson: string; password?: string; manager?: { username: string; password: string } | null }) => Promise<void>;
    };
  }
}

export function normalizeAndValidateStaffRecord(
  input: Omit<Staff, 'id'>,
  existing: readonly Staff[],
  excludeId?: string
): Omit<Staff, 'id'> | null {
  const fullName = typeof input.fullName === 'string' ? input.fullName.trim() : '';
  const nationalId = toEnglishDigits(String(input.nationalId || '')).trim();
  const validRoles = ['doctor', 'assistant', 'receptionist', 'insurance_manager', 'accountant', 'manager', 'tech_admin'];
  const validPayModels = ['fixed', 'shift', 'hourly', 'fixed_overtime', 'percentage'];
  const validStatuses = ['active', 'inactive'];
  const startDateJalali = toEnglishDigits(String(input.startDateJalali || '')).trim();
  const [year, month, day] = startDateJalali.split('/').map(Number);
  try { jalaliToGregorian(year, month, day); } catch { return null; }
  if (!fullName || !validRoles.includes(input.role) ||
      !validPayModels.includes(input.payModel) || !validStatuses.includes(input.status) ||
      (input.payModel !== 'percentage' && (!Number.isSafeInteger(input.baseRate) || input.baseRate < 0)) ||
      (input.overtimeRate !== undefined &&
        (!Number.isSafeInteger(input.overtimeRate) || input.overtimeRate < 0)) ||
      (input.payModel === 'fixed_overtime' &&
        (!Number.isSafeInteger(input.overtimeRate) || (input.overtimeRate ?? 0) <= 0)) ||
      (input.payModel === 'percentage' && (input.role !== 'doctor' || !Number.isSafeInteger(input.doctorCommissionRate) || (input.doctorCommissionRate ?? -1) < 0 || (input.doctorCommissionRate ?? 101) > 100)) ||
      !isValidIranianNationalId(nationalId) ||
      existing.some((member) =>
        member.id !== excludeId && toEnglishDigits(String(member.nationalId || '')).trim() === nationalId
      )) return null;

  const commissionRate = input.role === 'doctor'
    ? input.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE
    : undefined;
  const rates = input.doctorCommissionRates;
  const validRates = !rates || [rates.free, rates.franchise, rates.insurance].every((value) => Number.isSafeInteger(value) && value >= 0 && value <= 100);
  const validBasis = input.insuranceCommissionBasis === undefined || ['receipts', 'services'].includes(input.insuranceCommissionBasis);
  const schedules = input.doctorCommissionSchedules;
  const validSchedules = !schedules || ['monthly', 'quarterly'].includes(schedules.free) && ['monthly', 'quarterly'].includes(schedules.franchise) && ['monthly', 'quarterly'].includes(schedules.insurance);
  if (!validRates || !validBasis || !validSchedules || (input.role === 'doctor' &&
      (!Number.isSafeInteger(commissionRate) || (commissionRate ?? -1) < 0 || (commissionRate ?? 101) > 100))) {
    return null;
  }
  return {
    ...input,
    fullName,
    nationalId,
    startDateJalali,
    doctorCommissionRate: commissionRate,
  };
}

export function projectInstallmentPlansForClient(
  installmentPlans: readonly InstallmentPlan[],
  currentUser: User | null,
  activePatientFileNumber: number | null,
  canExposeClinicData: boolean,
  canViewPatientInstallments: boolean,
): InstallmentPlan[] {
  if (!canExposeClinicData || !canViewPatientInstallments) return [];

  const canViewAll = canViewAllInstallments(currentUser);
  const visiblePlans = canViewAll
    ? installmentPlans
    : activePatientFileNumber !== null
      ? installmentPlans.filter((plan) => plan.fileNumber === activePatientFileNumber)
      : [];

  return visiblePlans.map((plan) =>
    canViewAll || hasPermission(currentUser, 'view_patient_installments') ||
      (hasPermission(currentUser, 'create_installment_plans') && plan.createdBy === currentUser?.fullName)
      ? plan
      : redactInstallmentPlanForRestrictedPayment(plan, hasPermission(currentUser, 'delete_payments'))
  );
}

export function buildOrganizationInstallmentDues(
  installmentPlans: readonly InstallmentPlan[],
  getPatientByFileNumber: (fileNumber: number) => Patient | null,
  canRead: boolean,
) {
  // Do not touch the database-backed patient resolver until the authenticated
  // renderer has passed the mandatory clinic-recovery enrollment gate.
  if (!canRead) return [];

  const patientByFileNumber = new Map<number, Patient | null>();
  const getCachedPatient = (fileNumber: number): Patient | null => {
    if (!patientByFileNumber.has(fileNumber)) {
      patientByFileNumber.set(fileNumber, getPatientByFileNumber(fileNumber));
    }
    return patientByFileNumber.get(fileNumber) ?? null;
  };

  const rows = installmentPlans.flatMap((plan) => {
    if (plan.status === 'voided') return [];
    const patient = getCachedPatient(plan.fileNumber);
    if (!patient?.organizationName?.trim()) return [];
    return plan.installments
      .filter((item) => item.status !== 'paid' && item.amount > item.paidAmount)
      .map((item) => ({
        organizationName: patient.organizationName!.trim(),
        dueDateJalali: toEnglishDigits(item.dueDateJalali),
        patientKey: String(patient.fileNumber),
        planId: plan.id,
        installmentId: item.id,
        fileNumber: patient.fileNumber,
        patientName: patient.firstName + ' ' + patient.lastName,
        patientNationalId: patient.nationalId,
        patientPhone: patient.mobile || patient.phone || '',
        installmentIndex: item.installmentIndex,
        amount: item.amount,
        paidAmount: item.paidAmount,
        remaining: Math.max(0, item.amount - item.paidAmount),
      }));
  });
  const grouped = new Map<string, {
    organizationName: string;
    dueDateJalali: string;
    patients: Set<string>;
    installmentCount: number;
    totalDue: number;
    items: typeof rows;
  }>();
  rows.forEach((row) => {
    const key = `${row.organizationName}::${row.dueDateJalali}`;
    const current = grouped.get(key) || {
      organizationName: row.organizationName,
      dueDateJalali: row.dueDateJalali,
      patients: new Set<string>(),
      installmentCount: 0,
      totalDue: 0,
      items: [] as typeof rows,
    };
    current.patients.add(row.patientKey);
    current.installmentCount += 1;
    current.totalDue += row.remaining;
    current.items.push(row);
    grouped.set(key, current);
  });
  return [...grouped.values()].map(({ patients: patientSet, ...entry }) => ({
    ...entry,
    patientCount: patientSet.size,
    items: entry.items.sort((a, b) =>
      a.patientName.localeCompare(b.patientName, 'fa') || a.installmentIndex - b.installmentIndex
    ),
  })).sort((a, b) =>
    a.dueDateJalali.localeCompare(b.dueDateJalali) ||
    a.organizationName.localeCompare(b.organizationName, 'fa')
  );
}

export function settleTreatmentPersistenceWaiters(
  waiters: Map<string, Array<(persisted: boolean) => void>>,
  treatmentIds: readonly string[],
  persisted: boolean,
  stillPendingIds: ReadonlySet<string> = new Set(),
): void {
  for (const treatmentId of new Set(treatmentIds)) {
    if (persisted && stillPendingIds.has(treatmentId)) continue;
    const callbacks = waiters.get(treatmentId);
    if (!callbacks) continue;
    waiters.delete(treatmentId);
    callbacks.forEach((resolve) => resolve(persisted));
  }
}

export function isVisiblePatientBalanceAvailable(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

export function canSafelyApplyVisiblePatientBalanceDelta(balance: unknown, delta: number): boolean {
  if (!isVisiblePatientBalanceAvailable(balance)) return true;
  return Number.isSafeInteger(balance + delta);
}

export function resolveReferralInsuranceUsage(suppliedUsage: unknown, cachedUsage: number | null): number | null {
  return Number.isSafeInteger(suppliedUsage) && (suppliedUsage as number) >= 0
    ? suppliedUsage as number
    : cachedUsage;
}

function isStoredRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseStoredValue<T>(serialized: string, fallback: T, key?: string): T {
  const parsed: unknown = JSON.parse(serialized);
  if (Array.isArray(fallback)) {
    if (!Array.isArray(parsed) || !parsed.every(isStoredRecord)) {
      throw new Error('ساختار مجموعه ذخیره‌شده معتبر نیست.');
    }
  } else if (fallback !== null && typeof fallback === 'object' && !isStoredRecord(parsed)) {
    throw new Error('ساختار رکورد ذخیره‌شده معتبر نیست.');
  }
  const sanitized = key === 'patients' && Array.isArray(parsed)
    ? parsed.map((record) => {
        const { insuranceNumber: _legacyInsuranceNumber, ...patient } = record as Record<string, unknown>;
        return patient;
      })
    : parsed;
  return sanitized as T;
}

function isPackagedDesktopRuntime(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

function loadFromStorage<T>(key: string, fallback: T): T {
  if (isPackagedDesktopRuntime() && !window.clinicStorage) {
    hasStorageReadFailure = true;
    initialStorageReadError = initialStorageReadError || key;
    return fallback;
  }
  try {
    if (window.clinicStorage) {
      const encryptedValue = window.clinicStorage.getItem(key);
      if (encryptedValue !== null) {
        // A previous migration may have committed to SQLite and crashed before removing its plaintext localStorage source.
        if (isPackagedDesktopRuntime()) localStorage.removeItem(`saadat_${key}`);
        return parseStoredValue(encryptedValue, fallback, key);
      }

      // One-time migration: copy legacy browser data into encrypted app storage,
      // then remove the plaintext browser copy only after encryption succeeds.
      // Legacy migration is handled in the main process; never inspect or import renderer storage in the packaged app.
      if (isPackagedDesktopRuntime()) return fallback;
      const legacyValue = localStorage.getItem(`saadat_${key}`);
      if (legacyValue !== null) {
        const migratedValue = parseStoredValue<T>(legacyValue, fallback, key);
        window.clinicStorage.setItem(key, legacyValue);
        localStorage.removeItem(`saadat_${key}`);
        return migratedValue;
      }
      return fallback;
    }

    const saved = localStorage.getItem(`saadat_${key}`);
    if (saved !== null) return parseStoredValue(saved, fallback, key);
  } catch (e) {
    console.error(`Error loading ${key}`, e);
    hasStorageReadFailure = true;
    initialStorageReadError = initialStorageReadError || key;
    initialStorageReadMessage = initialStorageReadMessage ||
      (e instanceof Error ? e.message : String(e));
  }
  return fallback;
}

function saveManyToStorage(data: Record<string, unknown>, onComplete?: (success: boolean) => void): void {
  if (hasStorageReadFailure || hasStorageWriteFailure) { onComplete?.(false); return; }
  const reportFailure = (error: unknown) => {
    console.error('Atomic clinic data save failed:', error);
    const issue = error as { code?: unknown; message?: unknown } | null;
    const code = issue?.code === 'STORAGE_CORRUPT'
      ? 'STORAGE_CORRUPT'
      : issue?.code === 'STORAGE_UNAVAILABLE'
        ? 'STORAGE_UNAVAILABLE'
        : 'WRITE_REJECTED';
    const detail = {
      keys: Object.keys(data),
      message: typeof issue?.message === 'string' && issue.message.trim()
        ? issue.message
        : 'درخواست ذخیره‌سازی رد شد؛ اطلاعات جاری در پایگاه داده ثبت نشده‌اند.',
      code,
    };
    if (code === 'STORAGE_CORRUPT') {
      hasStorageWriteFailure = true;
      window.dispatchEvent(new CustomEvent('clinic-storage-error', { detail }));
    } else {
      // Authorization, validation and transient storage errors must not masquerade
      // as database corruption or launch the backup-restore workflow.
      window.dispatchEvent(new CustomEvent('clinic-storage-write-rejected', { detail }));
    }
  };
  if (isPackagedDesktopRuntime() && !window.clinicStorage) {
    const error = new Error('پل ذخیره‌سازی امن دسکتاپ در دسترس نیست.') as Error & { code: string };
    error.code = 'STORAGE_UNAVAILABLE';
    reportFailure(error);
    onComplete?.(false);
    return;
  }
  if (window.clinicStorage) {
    // Structured data crosses IPC directly; SQLite transactions and encrypted disk I/O happen in Electron's main process.
    void window.clinicStorage.setMany(data).then((result) => {
      if (result?.installmentPlanNumbers?.length) {
        window.dispatchEvent(new CustomEvent('clinic-installment-plan-numbers', {
          detail: result.installmentPlanNumbers,
        }));
      }
      onComplete?.(true);
    }).catch((error) => { reportFailure(error); onComplete?.(false); });
    return;
  }
  try {
    for (const [key, value] of Object.entries(data)) localStorage.setItem(`saadat_${key}`, JSON.stringify(value));
    onComplete?.(true);
  } catch (error) { reportFailure(error); onComplete?.(false); }
}

export const ClinicProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Section 13.3: First run always starts on Login Screen!
  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try { return isPackagedDesktopRuntime() ? ((window as any).clinicAuth?.getSession?.() || null) : null; } catch { return null; }
  });
  const [securityStatus, setSecurityStatus] = useState<DeviceSecurityStatus | null>(() => {
    try { return isPackagedDesktopRuntime() ? (window.clinicAuth?.securityStatus?.() || null) : null; } catch { return null; }
  });
  const [authBootstrapStatus, setAuthBootstrapStatus] = useState<AuthBootstrapStatus>(
    () => isPackagedDesktopRuntime() ? 'checking' : 'first-run'
  );
  const [authBootstrapMessage, setAuthBootstrapMessage] = useState<string | null>(null);
  const [recoveryEnrollmentRequired, setRecoveryEnrollmentRequired] = useState<boolean | null>(
    () => isPackagedDesktopRuntime() ? null : false
  );
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [storageRecoveryMessage, setStorageRecoveryMessage] = useState<string | null>(null);
  const [storageOperationError, setStorageOperationError] = useState<StorageOperationIssue | null>(null);
  const dismissStorageWarning = () => setStorageWarning(null);
  // Do not hydrate workflows, run background reconciliation, or persist state until the main process
  // has explicitly confirmed that mandatory recovery enrollment is complete. A renderer session can
  // already exist while the async bootstrap status is still pending.
  const canExposeClinicData = Boolean(recoveryEnrollmentRequired === false && currentUser && currentUser.role !== 'software_support' && !currentUser.mustChangePassword && !storageWarning && !hasStorageReadFailure && !hasStorageWriteFailure);
  useEffect(() => {
    if (initialStorageReadError) {
      setStorageWarning(initialStorageReadError);
      setStorageRecoveryMessage(initialStorageReadMessage || 'خواندن اطلاعات این بخش از پایگاه داده با خطا مواجه شد.');
      initialStorageReadError = null;
      initialStorageReadMessage = null;
    }
    const handleStorageError = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === 'string') {
        setStorageWarning(detail || 'اطلاعات');
        setStorageRecoveryMessage(null);
        return;
      }
      const issue = detail && typeof detail === 'object' ? detail as { keys?: unknown; message?: unknown } : {};
      const keys = Array.isArray(issue.keys) ? issue.keys.filter((key): key is string => typeof key === 'string') : [];
      setStorageWarning(keys.join('، ') || 'اطلاعات');
      setStorageRecoveryMessage(typeof issue.message === 'string' ? issue.message : null);
    };
    const handleWriteRejected = (event: Event) => {
      const detail = (event as CustomEvent<{ keys?: unknown; code?: unknown; message?: unknown }>).detail;
      const keys = Array.isArray(detail?.keys) ? detail.keys.filter((key): key is string => typeof key === 'string') : [];
      setStorageOperationError({
        keys,
        code: detail?.code === 'STORAGE_UNAVAILABLE' ? 'STORAGE_UNAVAILABLE' : 'WRITE_REJECTED',
        message: typeof detail?.message === 'string' ? detail.message : 'ذخیره تغییرات انجام نشد.',
      });
    };
    window.addEventListener('clinic-storage-error', handleStorageError);
    window.addEventListener('clinic-storage-write-rejected', handleWriteRejected);
    return () => {
      window.removeEventListener('clinic-storage-error', handleStorageError);
      window.removeEventListener('clinic-storage-write-rejected', handleWriteRejected);
    };
  }, []);

  // Renderer storage reads are intentionally denied before authentication. Ask the
  // main process for a non-sensitive bootstrap status instead of interpreting null
  // as proof that this is a brand-new clinic database.
  useEffect(() => {
    if (!isPackagedDesktopRuntime()) return;
    let active = true;
    const auth = window.clinicAuth;
    if (!auth?.status) {
      setAuthBootstrapMessage('وضعیت حساب‌های کاربری از پردازش امن برنامه دریافت نشد.');
      setAuthBootstrapStatus('recovery');
      return;
    }
    auth.status().then((status) => {
      if (!active) return;
      if (status.securityStatus) setSecurityStatus(status.securityStatus);
      const recoveryRequired = (status as any).recoveryEnrollmentRequired;
      setRecoveryEnrollmentRequired(typeof recoveryRequired === 'boolean' ? recoveryRequired : true);
      if (status.securityStatus?.locked || status.hasUsers) {
        setAuthBootstrapMessage(null);
        setAuthBootstrapStatus('login');
      } else if (status.hasClinicData) {
        setAuthBootstrapMessage('اطلاعات قبلی مطب در پایگاه داده شناسایی شد، اما حساب کاربری قابل ورود وجود ندارد. برای جلوگیری از بازنویسی اطلاعات، ساخت مدیر جدید غیرفعال شده است؛ نسخه پشتیبان معتبر را بازیابی کنید.');
        setAuthBootstrapStatus('recovery');
      } else if (status.requiresFirstRun) {
        setAuthBootstrapMessage(null);
        setAuthBootstrapStatus('first-run');
      } else {
        setAuthBootstrapMessage('وضعیت پایگاه داده برای راه‌اندازی اولیه قابل تأیید نیست؛ برای حفظ اطلاعات، بازیابی امن لازم است.');
        setAuthBootstrapStatus('recovery');
      }
    }).catch((error) => {
      if (!active) return;
      console.error('Could not inspect clinic authentication status:', error);
      const reason = error instanceof Error ? error.message : String(error || 'خطای نامشخص');
      setAuthBootstrapMessage('وضعیت پایگاه داده یا حساب‌های کاربری قابل تأیید نیست. جزئیات خطا: ' + reason);
      setAuthBootstrapStatus('recovery');
    });
    return () => { active = false; };
  }, []);
  const LEGACY_INITIAL_PASSWORD_HASH = 'pbkdf2$310000$c2FhZGF0LWNsaW5pYy1pbml0aWFsLWFjY291bnQtdjE=$5pNJqUpJH7MUjnhXGqEKgpQpVVpWgBHr/AcFZOkRVTU=';
  const [users, setUsers] = useState<User[]>(() => loadFromStorage<User[]>('users', []).map((user) => {
    const storedPermissions = Array.isArray(user.permissions) ? user.permissions : [];
    const storedSchemaVersion = user.permissionSchemaVersion ?? 0;
    const normalizedPermissions: User['permissions'] = user.role === 'manager'
      ? Object.keys(permissionRegistry.permissions) as Permission[]
      : user.role === 'software_support'
        ? []
        : storedSchemaVersion < 18
          ? user.role === 'tech_admin' && storedPermissions.includes('manage_features') && permissionAllowedForRole('manage_features', user.role)
            ? ['manage_features' as Permission]
            : []
          : normalizePermissionTreeSelection(storedPermissions.filter(permission => canAssignPermission(permission, user.role)));

    const passwordHash = user.passwordHash || (isPackagedDesktopRuntime() ? undefined : LEGACY_INITIAL_PASSWORD_HASH);
    return {
      ...user,
      permissions: normalizedPermissions,
      permissionSchemaVersion: CURRENT_PERMISSION_SCHEMA_VERSION,
      passwordHash,
      mustChangePassword: user.mustChangePassword ?? passwordHash === LEGACY_INITIAL_PASSWORD_HASH,
    };
  }));
  const [clinicIdentity, setClinicIdentity] = useState<ClinicIdentity>(() => {
    if (isPackagedDesktopRuntime()) {
      try {
        return { ...INITIAL_CLINIC_IDENTITY, ...(window.clinicBranding?.getIdentity() || {}) };
      } catch (error) {
        console.error('Could not load public clinic branding before login:', error);
        return INITIAL_CLINIC_IDENTITY;
      }
    }
    return loadFromStorage('identity', INITIAL_CLINIC_IDENTITY);
  });
  const [activeModule, setActiveModule] = useState<string>('dashboard');

  // Active Patient Context (Starts null - Rule 12.1)
  const [patients, setPatientState] = useState<Patient[]>(() =>
    isPackagedDesktopRuntime() ? [] : loadFromStorage<Patient[]>('patients', [])
  );
  const setPatients = useCallback<React.Dispatch<React.SetStateAction<Patient[]>>>((update) => {
    setPatientState(previous => {
      const next = typeof update === 'function' ? update(previous) : update;
      return isPackagedDesktopRuntime() ? next.slice(0, 200) : next;
    });
  }, []);
  const patientCacheRef = useRef<Patient[]>(patients);
  patientCacheRef.current = patients;
  const [activePatient, setActivePatient] = useState<Patient | null>(null);
  const [activeReferralLetterId, setActiveReferralLetterId] = useState<string | null>(null);

  const cachePatientRecord = useCallback((patient: Patient) => {
    setPatients(previous => {
      const index = previous.findIndex(item => item.id === patient.id);
      if (index >= 0) {
        if (JSON.stringify(previous[index]) === JSON.stringify(patient)) return previous;
        const next = [...previous];
        next[index] = patient;
        return next;
      }
      return [patient, ...previous].slice(0, 200);
    });
  }, [setPatients]);

  const getPatientByFileNumber = useCallback((fileNumber: number): Patient | null => {
    // The main process intentionally rejects storage IPC during recovery enrollment.
    // Keep render-time and validation lookups away from that IPC until the gate is open.
    if (!canExposeClinicData || !Number.isSafeInteger(fileNumber) || fileNumber <= 0) return null;
    const cached = patientCacheRef.current.find(patient => patient.fileNumber === fileNumber);
    if (cached) return cached;
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientByFileNumberSync) {
      try {
        const patient = window.clinicStorage.getPatientByFileNumberSync(fileNumber);
        if (patient) cachePatientRecord(patient);
        return patient;
      } catch (error) {
        console.error('Could not load a patient by file number:', error);
        return null;
      }
    }
    return patientCacheRef.current.find(patient => patient.fileNumber === fileNumber) || null;
  }, [cachePatientRecord, canExposeClinicData]);

  const getPatientById = useCallback((id: string): Patient | null => {
    if (!canExposeClinicData || typeof id !== 'string' || !id.trim()) return null;
    const cached = patientCacheRef.current.find(patient => patient.id === id);
    if (cached) return cached;
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientByIdSync) {
      try {
        const patient = window.clinicStorage.getPatientByIdSync(id);
        if (patient) cachePatientRecord(patient);
        return patient;
      } catch (error) {
        console.error('Could not load a patient by ID:', error);
        return null;
      }
    }
    return patientCacheRef.current.find(patient => patient.id === id) || null;
  }, [cachePatientRecord, canExposeClinicData]);

  // Appointments
  const [appointments, setAppointmentState] = useState<Appointment[]>(() => loadFromStorage<Appointment[]>('appointments', []));
  const setAppointments = useCallback<React.Dispatch<React.SetStateAction<Appointment[]>>>((update) => {
    setAppointmentState(previous => {
      const next = typeof update === 'function' ? update(previous) : update;
      return isPackagedDesktopRuntime() ? next.slice(0, 200) : next;
    });
  }, []);
  const pendingAppointmentChangesRef = useRef<Appointment[]>([]);
  const getAppointmentById = useCallback((id: string): Appointment | null => {
    if (typeof id !== 'string' || !id.trim() || id.length > 128) return null;
    const cached = appointments.find(appointment => appointment.id === id);
    if (cached) return cached;
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getAppointmentByIdSync) {
      return window.clinicStorage.getAppointmentByIdSync(id);
    }
    return null;
  }, [appointments]);
  const getAppointmentsForDoctorDate = useCallback((dateJalali: string, doctorId: string): Appointment[] => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getAppointmentsForDoctorDateSync) {
      return window.clinicStorage.getAppointmentsForDoctorDateSync({ dateJalali, doctorId });
    }
    return appointments.filter(appointment =>
      appointment.isDeleted !== true &&
      appointment.doctorId === doctorId &&
      normalizeJalaliDateKey(appointment.dateJalali) === normalizeJalaliDateKey(dateJalali)
    );
  }, [appointments]);

  // Treatments & Dental
  const [treatments, setTreatments] = useState<TreatmentRecord[]>(() => loadFromStorage<TreatmentRecord[]>('treatments', []));

  // Payments & Installments
  const [payments, setPayments] = useState<PaymentRecord[]>(() => loadFromStorage<PaymentRecord[]>('payments', []));

  const activityCacheRef = useRef<{ treatments: TreatmentRecord[]; payments: PaymentRecord[] }>({
    treatments,
    payments,
  });
  const recentActivityCacheRef = useRef<{ treatments: TreatmentRecord[]; payments: PaymentRecord[] }>({
    treatments,
    payments,
  });
  recentActivityCacheRef.current = { treatments, payments };
  const pendingActivityChangesRef = useRef<{
    treatments: { upsert: TreatmentRecord[]; deleteIds: string[] };
    payments: { upsert: PaymentRecord[]; deleteIds: string[] };
  }>({
    treatments: { upsert: [], deleteIds: [] },
    payments: { upsert: [], deleteIds: [] },
  });
  const emptyActivityChanges = () => ({
    treatments: { upsert: [] as TreatmentRecord[], deleteIds: [] as string[] },
    payments: { upsert: [] as PaymentRecord[], deleteIds: [] as string[] },
  });
  const queueActivityUpsert = (key: 'treatments' | 'payments', record: TreatmentRecord | PaymentRecord) => {
    const patch = pendingActivityChangesRef.current[key] as { upsert: Array<TreatmentRecord | PaymentRecord>; deleteIds: string[] };
    patch.deleteIds = patch.deleteIds.filter(id => id !== record.id);
    const existingIndex = patch.upsert.findIndex(item => item.id === record.id);
    if (existingIndex >= 0) patch.upsert[existingIndex] = record;
    else patch.upsert.push(record);
    if (key === 'treatments') {
      const rows = activityCacheRef.current.treatments.filter(item => item.id !== record.id);
      activityCacheRef.current.treatments = [...rows, record as TreatmentRecord];
    } else {
      const rows = activityCacheRef.current.payments.filter(item => item.id !== record.id);
      activityCacheRef.current.payments = [...rows, record as PaymentRecord];
    }
  };
  const queueActivityDelete = (key: 'treatments' | 'payments', id: string) => {
    const patch = pendingActivityChangesRef.current[key] as { upsert: Array<TreatmentRecord | PaymentRecord>; deleteIds: string[] };
    patch.upsert = patch.upsert.filter(item => item.id !== id);
    if (!patch.deleteIds.includes(id)) patch.deleteIds.push(id);
    if (key === 'treatments') activityCacheRef.current.treatments = activityCacheRef.current.treatments.filter(item => item.id !== id);
    else activityCacheRef.current.payments = activityCacheRef.current.payments.filter(item => item.id !== id);
  };
  const findActivityRecord = <T extends TreatmentRecord | PaymentRecord>(key: 'treatments' | 'payments', id: string): T | null => {
    const cached = (key === 'treatments' ? activityCacheRef.current.treatments : activityCacheRef.current.payments)
      .find(item => item.id === id);
    if (cached) return cached as T;
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getActivityRecordSync) {
      try {
        const record = window.clinicStorage.getActivityRecordSync(key, id);
        if (record) return record as T;
      } catch (error) {
        console.error('Could not load one activity record:', error);
      }
    }
    return null;
  };
  const getCachedTreatments = () => [...new Map(
    [...treatments, ...activityCacheRef.current.treatments].map(record => [record.id, record])
  ).values()];
  const cachePatientActivityRows = (key: 'treatments' | 'payments', fileNumber: number, records: Array<TreatmentRecord | PaymentRecord>) => {
    if (key === 'treatments') {
      const existingForPatient = activityCacheRef.current.treatments.filter(item => item.fileNumber === fileNumber);
      const recentRows = recentActivityCacheRef.current.treatments;
      const recentIds = new Set(recentRows.map(item => item.id));
      const next = [...recentRows, ...existingForPatient, ...(records as TreatmentRecord[])];
      activityCacheRef.current.treatments = [...new Map(next.map(item => [item.id, item])).values()]
        .filter(item => recentIds.has(item.id) || item.fileNumber === fileNumber);
    } else {
      const existingForPatient = activityCacheRef.current.payments.filter(item => item.fileNumber === fileNumber);
      const recentRows = recentActivityCacheRef.current.payments;
      const recentIds = new Set(recentRows.map(item => item.id));
      const next = [...recentRows, ...existingForPatient, ...(records as PaymentRecord[])];
      activityCacheRef.current.payments = [...new Map(next.map(item => [item.id, item])).values()]
        .filter(item => recentIds.has(item.id) || item.fileNumber === fileNumber);
    }
  };

  const [installmentPlans, setInstallmentPlans] = useState<InstallmentPlan[]>(() => loadFromStorage<InstallmentPlan[]>('installment_plans', []));
  // Patient-scoped installment projections are read-only UI state, never a full
  // collection snapshot. Keep their exact array identity so persistence can skip
  // these temporary replacements without suppressing later real user edits.
  const transientInstallmentPlansRef = useRef<InstallmentPlan[] | null>(null);
  const installmentPlansStateRef = useRef(installmentPlans);
  installmentPlansStateRef.current = installmentPlans;
  const setTransientInstallmentPlans = (plans: InstallmentPlan[]) => {
    transientInstallmentPlansRef.current = plans;
    installmentPlansStateRef.current = plans;
    setInstallmentPlans(plans);
  };

  useEffect(() => {
    const applyAuthoritativePlanNumbers = (event: Event) => {
      const rows = (event as CustomEvent<Array<{ id: string; planNumber: number }>>).detail;
      if (!Array.isArray(rows)) return;
      const numbers = new Map(rows.filter(row => row && typeof row.id === 'string' && Number.isSafeInteger(row.planNumber))
        .map(row => [row.id, row.planNumber] as const));
      if (!numbers.size) return;
      for (const number of numbers.values()) lastInstallmentPlanNumber = Math.max(lastInstallmentPlanNumber, number);
      setTransientInstallmentPlans(installmentPlansStateRef.current.map(plan => numbers.has(plan.id)
        ? { ...plan, planNumber: numbers.get(plan.id)! }
        : plan));
      setPayments(previous => {
        const applyNumber = (payment: PaymentRecord): PaymentRecord => {
          const assignedNumber = payment.installmentPaymentKind === 'downpayment' && payment.installmentPlanId
            ? numbers.get(payment.installmentPlanId)
            : undefined;
          return assignedNumber === undefined
            ? payment
            : { ...payment, notes: 'پیش‌پرداخت طرح اقساط ' + assignedNumber };
        };
        const updated = previous.map(applyNumber);
        activityCacheRef.current.payments = activityCacheRef.current.payments.map(applyNumber);
        return updated;
      });
    };
    window.addEventListener('clinic-installment-plan-numbers', applyAuthoritativePlanNumbers);
    return () => window.removeEventListener('clinic-installment-plan-numbers', applyAuthoritativePlanNumbers);
  }, []);

  // Insurance & Tariffs
  const [insurers, setInsurers] = useState<InsuranceCompany[]>(() => {
    const stored = loadFromStorage<InsuranceCompany[]>('insurers', INITIAL_INSURERS);
    // Migrate older fresh installs that persisted an empty insurer list before defaults were seeded.
    return stored.length > 0 ? stored : INITIAL_INSURERS;
  });
  const [tariffs, setTariffs] = useState<TariffItem[]>(() => loadFromStorage<TariffItem[]>('tariffs', []));
  const [claims, setClaims] = useState<InsuranceClaim[]>(() => loadFromStorage<InsuranceClaim[]>('claims', []));
  const [insuranceReceipts, setInsuranceReceipts] = useState<InsuranceReceiptRecord[]>(() =>
    loadFromStorage<InsuranceReceiptRecord[]>('insurance_receipts', [])
  );

  // Accounting & Expenses
  const [expenses, setExpenses] = useState<ExpenseRecord[]>(() => {
    const stored = loadFromStorage<ExpenseRecord[]>('expenses', []);
    return isPackagedDesktopRuntime() ? stored.slice(0, 200) : stored;
  });
  const expensesRef = useRef(expenses);
  expensesRef.current = expenses;
  const commissionExpenseMigrationSignatureRef = useRef('');

  // Staff & Shifts
  const [staffList, setStaffList] = useState<Staff[]>(() => loadFromStorage<Staff[]>('staff', []));
  const staffListRef = useRef(staffList);
  useEffect(() => { staffListRef.current = staffList; }, [staffList]);
  const [shifts, setShifts] = useState<StaffShift[]>(() => loadFromStorage<StaffShift[]>('shifts', []));
  const [doctorCommissionPayments, setDoctorCommissionPayments] = useState<DoctorCommissionPayment[]>(() => loadFromStorage<DoctorCommissionPayment[]>('doctor_commission_payments', []));
  const [doctorPayrollPayments, setDoctorPayrollPayments] = useState<DoctorPayrollPayment[]>(() => loadFromStorage<DoctorPayrollPayment[]>('doctor_payroll_payments', []));

  // Inventory
  const [inventory, setInventory] = useState<InventoryItem[]>(() => loadFromStorage<InventoryItem[]>('inventory', []));
  const [inventoryTransactions, setInventoryTransactionState] = useState<InventoryTransaction[]>(() =>
    loadFromStorage<InventoryTransaction[]>('inventory_tx', [])
  );
  const setInventoryTransactions = useCallback<React.Dispatch<React.SetStateAction<InventoryTransaction[]>>>((update) => {
    setInventoryTransactionState(previous => {
      const next = typeof update === 'function' ? update(previous) : update;
      return isPackagedDesktopRuntime() ? next.slice(0, 200) : next;
    });
  }, []);

  // Configurable Dropdowns
  const [configurableOptions, setConfigurableOptions] = useState<ConfigurableOption[]>(() => loadFromStorage('options', INITIAL_CONFIGURABLE_OPTIONS));

  // Feature Flags (Section 13.4)
  const [featureFlags, setFeatureFlags] = useState<FeatureFlag[]>(() => loadFromStorage('features', INITIAL_FEATURE_FLAGS));

  // Audit Logs (Section 4.15)
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => loadFromStorage<AuditLog[]>('audit', []));
  const auditLogsRef = useRef(auditLogs);
  auditLogsRef.current = auditLogs;

  // Work Day (Section 4.16)
  const [workDay, setWorkDay] = useState<WorkDay>(() => loadFromStorage<WorkDay>('workday', { dateJalali: getCurrentJalaliDate(), isOpen: true, openedAtJalali: `${getCurrentJalaliDate()} - ${getCurrentTehranTime()}`, snapshot: { appointmentsCount: 0, treatmentsCount: 0, grossRevenue: 0, cashCollected: 0, posCollected: 0, expensesTotal: 0, inventoryChanges: 0 } }));
  const currentDate = getCurrentJalaliDate();
  const isCurrentWorkDayOpen = isWorkDayOpenForDate(workDay, currentDate);
  const canReadOrganizationInstallmentDues = canExposeClinicData && canViewAllInstallments(currentUser);
  const organizationInstallmentDues = useMemo(
    () => buildOrganizationInstallmentDues(
      installmentPlans,
      getPatientByFileNumber,
      canReadOrganizationInstallmentDues,
    ),
    [installmentPlans, getPatientByFileNumber, canReadOrganizationInstallmentDues],
  );

  // A closed workday must never block operations on a later Jalali date.
  // Reconcile on focus/visibility changes and once at Tehran midnight; avoid
  // waking the renderer every minute while the clinic application is idle.
  useEffect(() => {
    if (!canExposeClinicData) return;
    let midnightTimer: number | null = null;
    const reconcileWorkDay = () => {
      const today = getCurrentJalaliDate();
      setWorkDay((previous) => getWorkDayForCurrentDate(previous, today, getCurrentTehranTime()));
    };
    const scheduleNextMidnight = () => {
      if (midnightTimer !== null) window.clearTimeout(midnightTimer);
      const delay = millisecondsUntilNextCalendarDay(new Date(), 'Asia/Tehran');
      midnightTimer = window.setTimeout(() => {
        midnightTimer = null;
        reconcileWorkDay();
        scheduleNextMidnight();
      }, delay);
    };
    const reconcileAndReschedule = () => {
      reconcileWorkDay();
      scheduleNextMidnight();
    };

    reconcileWorkDay();
    scheduleNextMidnight();
    window.addEventListener('focus', reconcileAndReschedule);
    document.addEventListener('visibilitychange', reconcileAndReschedule);
    return () => {
      if (midnightTimer !== null) window.clearTimeout(midnightTimer);
      midnightTimer = null;
      window.removeEventListener('focus', reconcileAndReschedule);
      document.removeEventListener('visibilitychange', reconcileAndReschedule);
    };
  }, [canExposeClinicData]);

  // Persist only collections whose state reference changed; a SQLite write must not rewrite every table.
  // Login, password recovery and storage-recovery screens must never write partially loaded records.
  const lastPersistedSnapshot = useRef<Record<string, unknown> | null>(null);
  const pendingPatientChangesRef = useRef<Patient[]>([]);
  const pendingInsuranceReceiptChangesRef = useRef<InsuranceReceiptRecord[]>([]);
  const pendingExpenseChangesRef = useRef<ExpenseRecord[]>([]);
  const pendingAuditChangesRef = useRef<AuditLog[]>([]);
  const pendingInventoryTransactionChangesRef = useRef<InventoryTransaction[]>([]);
  const pendingInventorySnapshotRef = useRef<InventoryItem[] | null>(null);
  const treatmentPersistenceWaitersRef = useRef(new Map<string, Array<(persisted: boolean) => void>>());
  const waitForTreatmentPersistence = (treatmentId: string): Promise<boolean> => {
    if (typeof treatmentId !== 'string' || !treatmentId.trim()) return Promise.resolve(false);
    return new Promise((resolve) => {
      const callbacks = treatmentPersistenceWaitersRef.current.get(treatmentId) || [];
      callbacks.push(resolve);
      treatmentPersistenceWaitersRef.current.set(treatmentId, callbacks);
    });
  };
  useEffect(() => {
    const snapshot: Record<string, unknown> = {
      users,
      identity: clinicIdentity,
      patients,
      appointments,
      installment_plans: installmentPlans,
      insurers,
      tariffs,
      claims,
      insurance_receipts: insuranceReceipts,
      expenses,
      staff: staffList,
      shifts,
      doctor_commission_payments: doctorCommissionPayments,
      doctor_payroll_payments: doctorPayrollPayments,
      inventory,
      inventory_tx: inventoryTransactions,
      options: configurableOptions,
      features: featureFlags,
      audit: auditLogs,
      workday: workDay,
    };
    const previous = lastPersistedSnapshot.current;
    lastPersistedSnapshot.current = snapshot;
    // Hydration is read-only. Persist only deliberate state changes after the first complete render.
    if (!previous || !canExposeClinicData) return;
    const changed = Object.fromEntries(Object.entries(snapshot).filter(([key, value]) => previous[key] !== value));
    if (Object.prototype.hasOwnProperty.call(changed, 'appointments')) {
      const previousAppointments = Array.isArray(previous.appointments) ? previous.appointments as Appointment[] : [];
      const previousById = new Map(previousAppointments.map(appointment => [appointment.id, appointment]));
      const pendingById = new Map(pendingAppointmentChangesRef.current.map(appointment => [appointment.id, appointment]));
      for (const appointment of appointments) {
        const before = previousById.get(appointment.id);
        if (!before || JSON.stringify(before) !== JSON.stringify(appointment)) {
          pendingById.set(appointment.id, appointment);
        }
      }
      pendingAppointmentChangesRef.current = [...pendingById.values()];
      delete changed.appointments;
    }
    const patientRowsById = new Map<string, Patient>();
    for (const patient of pendingPatientChangesRef.current) patientRowsById.set(patient.id, patient);
    if (Object.prototype.hasOwnProperty.call(changed, 'patients')) {
      const previousPatients = Array.isArray(previous.patients) ? previous.patients as Patient[] : [];
      const previousById = new Map(previousPatients.map(patient => [patient.id, patient]));
      const nextPatients = Array.isArray(patients) ? patients : [];
      for (const patient of nextPatients) {
        const before = previousById.get(patient.id);
        if (!before || JSON.stringify(before) !== JSON.stringify(patient)) {
          patientRowsById.set(patient.id, patient);
        }
      }
      // Hard deletion of a patient is never inferred from an omitted renderer row.
      delete changed.patients;
    }
    if (patientRowsById.size > 0) {
      if (patientRowsById.size <= 200) {
        changed.patient_changes = { upsert: [...patientRowsById.values()] };
        delete changed.patients;
      } else {
        // Large backup restores/imports keep the established full-collection path.
        changed.patients = patients;
      }
      pendingPatientChangesRef.current = [];
    }
    const receiptRowsById = new Map<string, InsuranceReceiptRecord>();
    for (const receipt of pendingInsuranceReceiptChangesRef.current) receiptRowsById.set(receipt.id, receipt);
    if (Object.prototype.hasOwnProperty.call(changed, 'insurance_receipts')) {
      const previousReceipts = Array.isArray(previous.insurance_receipts)
        ? previous.insurance_receipts as InsuranceReceiptRecord[] : [];
      const previousById = new Map(previousReceipts.map(receipt => [receipt.id, receipt]));
      for (const receipt of insuranceReceipts) {
        const before = previousById.get(receipt.id);
        if (!before) receiptRowsById.set(receipt.id, receipt);
        else if (JSON.stringify(before) !== JSON.stringify(receipt)) {
          console.error('Stored insurance receipts are append-only; an existing receipt edit was ignored.');
        }
      }
      delete changed.insurance_receipts;
    }
    if (receiptRowsById.size > 0) {
      if (receiptRowsById.size > 200) {
        // Backup imports and large restores retain the complete collection path.
        changed.insurance_receipts = insuranceReceipts;
      } else {
        changed.insurance_receipt_changes = { upsert: [...receiptRowsById.values()] };
      }
      pendingInsuranceReceiptChangesRef.current = [];
    }
    const expenseRowsById = new Map<string, ExpenseRecord>();
    for (const expense of pendingExpenseChangesRef.current) expenseRowsById.set(expense.id, expense);
    if (Object.prototype.hasOwnProperty.call(changed, 'expenses')) {
      const previousExpenses = Array.isArray(previous.expenses)
        ? previous.expenses as ExpenseRecord[] : [];
      const previousById = new Map(previousExpenses.map(expense => [expense.id, expense]));
      for (const expense of expenses) {
        const before = previousById.get(expense.id);
        if (!before) expenseRowsById.set(expense.id, expense);
        else if (JSON.stringify(before) !== JSON.stringify(expense)) {
          console.error('Stored expenses are append-only; an existing expense edit was ignored.');
        }
      }
      delete changed.expenses;
    }
    if (expenseRowsById.size > 0) {
      const batch = [...expenseRowsById.values()].slice(0, 200);
      changed.expense_changes = { upsert: batch };
      pendingExpenseChangesRef.current = [...expenseRowsById.values()].slice(200);
    }
    const inventoryTransactionRowsById = new Map<string, InventoryTransaction>();
    for (const record of pendingInventoryTransactionChangesRef.current) inventoryTransactionRowsById.set(record.id, record);
    if (Object.prototype.hasOwnProperty.call(changed, 'inventory_tx')) {
      const previousRows = Array.isArray(previous.inventory_tx) ? previous.inventory_tx as InventoryTransaction[] : [];
      const previousById = new Map(previousRows.map(record => [record.id, record]));
      for (const record of inventoryTransactions) {
        const before = previousById.get(record.id);
        if (!before) inventoryTransactionRowsById.set(record.id, record);
        else if (JSON.stringify(before) !== JSON.stringify(record)) console.error('Inventory transaction history is append-only; an existing movement edit was ignored.');
      }
      delete changed.inventory_tx;
    }
    if (inventoryTransactionRowsById.size > 0) {
      const rows = [...inventoryTransactionRowsById.values()];
      changed.inventory_tx_changes = { upsert: rows.slice(0, 200) };
      pendingInventoryTransactionChangesRef.current = rows.slice(200);
      pendingInventorySnapshotRef.current = inventory;
    }
    if (pendingInventorySnapshotRef.current) changed.inventory = pendingInventorySnapshotRef.current;

    const auditRowsById = new Map<string, AuditLog>();
    for (const entry of pendingAuditChangesRef.current) auditRowsById.set(entry.id, entry);
    if (Object.prototype.hasOwnProperty.call(changed, 'audit')) {
      const previousAudit = Array.isArray(previous.audit) ? previous.audit as AuditLog[] : [];
      const previousIds = new Set(previousAudit.map(entry => entry.id));
      for (const entry of auditLogs) if (!previousIds.has(entry.id)) auditRowsById.set(entry.id, entry);
      delete changed.audit;
    }
    if (auditRowsById.size > 0) {
      const rows = [...auditRowsById.values()];
      changed.audit_changes = { upsert: rows.slice(0, 200) };
      pendingAuditChangesRef.current = rows.slice(200);
    }

    const transientPlans = transientInstallmentPlansRef.current;
    if (transientPlans) {
      // Do not persist an empty or patient-filtered projection as though it were
      // the user's complete installment collection. Only suppress the exact
      // transient snapshot; a later real update has a different array identity.
      if (snapshot.installment_plans === transientPlans) delete changed.installment_plans;
      transientInstallmentPlansRef.current = null;
    }
    const pending = pendingActivityChangesRef.current;
    const hasActivityChanges = pendingAppointmentChangesRef.current.length > 0 ||
      (['treatments', 'payments'] as const).some(key =>
        pending[key].upsert.length > 0 || pending[key].deleteIds.length > 0
      );
    const hasAuditChanges = Object.prototype.hasOwnProperty.call(changed, 'audit_changes') || pendingAuditChangesRef.current.length > 0;
    const hasInventoryTransactionChanges = Object.prototype.hasOwnProperty.call(changed, 'inventory_tx_changes') || pendingInventoryTransactionChangesRef.current.length > 0;
    if (Object.keys(changed).length === 0 && !hasActivityChanges && !hasAuditChanges && !hasInventoryTransactionChanges) return;
    // Persist referenced parent collections with child updates. On a fresh SQLite install,
    // seeded insurers/patients/staff/inventory may exist only in renderer defaults until first write.
    const persistenceParents: Record<string, string[]> = {
      appointments: [],
      treatments: [],
      payments: [],
      installment_plans: [],
      tariffs: ['insurers'],
      claims: ['insurers'],
      insurance_receipts: ['insurers', 'claims'],
      shifts: ['staff'],
      doctor_commission_payments: ['staff'],
      doctor_payroll_payments: ['staff'],
      inventory_tx: ['inventory'],
      inventory_tx_changes: ['inventory'],
    };
    const insurerCollectionWritePermissions: Permission[] = [
      'create_insurance', 'edit_insurance', 'delete_insurance', 'approve_insurance',
    ];
    const canWriteInsurerCollection = currentUser?.role === 'manager' ||
      insurerCollectionWritePermissions.some(permission => hasPermission(currentUser, permission));
    // Restricted users receive a redacted insurer projection, never an editable insurer collection.
    if (!canWriteInsurerCollection) delete changed.insurers;
    for (const key of Object.keys(changed)) {
      for (const parent of persistenceParents[key] || []) {
        // Insurer projections sent to treatment/referral users contain only safe references.
        // Never echo that read-only projection back as an insurer-administration write.
        if (parent === 'insurers' && !canWriteInsurerCollection) continue;
        if (!Object.prototype.hasOwnProperty.call(changed, parent)) changed[parent] = snapshot[parent];
      }
    }
    // Keep snapshot order so parent collections are written before their dependent collections.
    const orderedChanges = Object.fromEntries(Object.entries(snapshot).filter(([key]) =>
      Object.prototype.hasOwnProperty.call(changed, key)
    ));
    if (changed.patient_changes) orderedChanges.patient_changes = changed.patient_changes;
    if (changed.insurance_receipt_changes) orderedChanges.insurance_receipt_changes = changed.insurance_receipt_changes;
    if (changed.expense_changes) orderedChanges.expense_changes = changed.expense_changes;
    if (changed.audit_changes) orderedChanges.audit_changes = changed.audit_changes;
    if (changed.inventory_tx_changes) orderedChanges.inventory_tx_changes = changed.inventory_tx_changes;
    const outgoingInventoryTransactionChanges = changed.inventory_tx_changes as { upsert: InventoryTransaction[] } | undefined;
    const inventorySnapshotForWrite = pendingInventorySnapshotRef.current;
    const requeueInventoryTransactionChanges = () => {
      if (!outgoingInventoryTransactionChanges?.upsert.length) return;
      const merged = new Map<string, InventoryTransaction>();
      for (const record of outgoingInventoryTransactionChanges.upsert) merged.set(record.id, record);
      for (const record of pendingInventoryTransactionChangesRef.current) merged.set(record.id, record);
      pendingInventoryTransactionChangesRef.current = [...merged.values()];
      if (inventorySnapshotForWrite) pendingInventorySnapshotRef.current = inventorySnapshotForWrite;
      setInventoryTransactions(previous => [...previous]);
      setInventory(previous => [...previous]);
    };
    const completeInventoryTransactionWrite = () => {
      if (pendingInventoryTransactionChangesRef.current.length > 0) setInventoryTransactions(previous => [...previous]);
      else if (pendingInventorySnapshotRef.current === inventorySnapshotForWrite) pendingInventorySnapshotRef.current = null;
    };
    const outgoingAuditChanges = changed.audit_changes as { upsert: AuditLog[] } | undefined;
    const requeueAuditChanges = () => {
      if (!outgoingAuditChanges?.upsert.length) return;
      const merged = new Map<string, AuditLog>();
      for (const entry of outgoingAuditChanges.upsert) merged.set(entry.id, entry);
      for (const entry of pendingAuditChangesRef.current) merged.set(entry.id, entry);
      pendingAuditChangesRef.current = [...merged.values()];
      setAuditLogs(previous => [...previous]);
    };
    const outgoingExpenseChanges = changed.expense_changes as { upsert: ExpenseRecord[] } | undefined;
    const requeueExpenseChanges = () => {
      if (!outgoingExpenseChanges?.upsert.length) return;
      const merged = new Map<string, ExpenseRecord>();
      for (const expense of outgoingExpenseChanges.upsert) merged.set(expense.id, expense);
      for (const expense of pendingExpenseChangesRef.current) merged.set(expense.id, expense);
      pendingExpenseChangesRef.current = [...merged.values()];
      setExpenses(previous => [...previous]);
    };
    const outgoingReceiptChanges = changed.insurance_receipt_changes as { upsert: InsuranceReceiptRecord[] } | undefined;
    const requeueInsuranceReceiptChanges = () => {
      if (!outgoingReceiptChanges?.upsert.length) return;
      const merged = new Map<string, InsuranceReceiptRecord>();
      for (const receipt of outgoingReceiptChanges.upsert) merged.set(receipt.id, receipt);
      for (const receipt of pendingInsuranceReceiptChangesRef.current) merged.set(receipt.id, receipt);
      pendingInsuranceReceiptChangesRef.current = [...merged.values()];
      setInsuranceReceipts(previous => [...previous]);
    };
    const outgoingPatientChanges = changed.patient_changes as { upsert: Patient[] } | undefined;
    const requeuePatientChanges = () => {
      if (!outgoingPatientChanges?.upsert.length) return;
      const merged = new Map<string, Patient>();
      for (const patient of outgoingPatientChanges.upsert) merged.set(patient.id, patient);
      for (const patient of pendingPatientChangesRef.current) merged.set(patient.id, patient);
      pendingPatientChangesRef.current = [...merged.values()];
      setPatients(previous => [...previous]);
    };
    if (hasActivityChanges) {
      const outgoing = JSON.parse(JSON.stringify({
        ...pending,
        appointments: { upsert: pendingAppointmentChangesRef.current, deleteIds: [] as string[] },
      })) as typeof pending & { appointments: { upsert: Appointment[]; deleteIds: string[] } };
      orderedChanges.activity_changes = outgoing;
      pendingActivityChangesRef.current = emptyActivityChanges();
      pendingAppointmentChangesRef.current = [];
      const outgoingTreatmentIds = [
        ...outgoing.treatments.upsert.map(record => record.id),
        ...outgoing.treatments.deleteIds,
      ];
      saveManyToStorage(orderedChanges, success => {
        const stillPendingTreatmentIds = new Set([
          ...pendingActivityChangesRef.current.treatments.upsert.map(record => record.id),
          ...pendingActivityChangesRef.current.treatments.deleteIds,
        ]);
        settleTreatmentPersistenceWaiters(
          treatmentPersistenceWaitersRef.current,
          outgoingTreatmentIds,
          success,
          stillPendingTreatmentIds,
        );
        if (success) {
          if (pendingExpenseChangesRef.current.length > 0) setExpenses(previous => [...previous]);
          if (pendingAuditChangesRef.current.length > 0) setAuditLogs(previous => [...previous]);
          completeInventoryTransactionWrite();
          return;
        }
        requeuePatientChanges();
        requeueInsuranceReceiptChanges();
        requeueExpenseChanges();
        requeueAuditChanges();
        requeueInventoryTransactionChanges();
        if (outgoing.appointments.upsert.length) {
          const mergedAppointments = new Map<string, Appointment>();
          for (const appointment of outgoing.appointments.upsert) mergedAppointments.set(appointment.id, appointment);
          for (const appointment of pendingAppointmentChangesRef.current) mergedAppointments.set(appointment.id, appointment);
          pendingAppointmentChangesRef.current = [...mergedAppointments.values()];
          setAppointments(previous => [...previous]);
        }
        const current = pendingActivityChangesRef.current;
        for (const key of ['treatments', 'payments'] as const) {
          if (key === 'treatments') {
            const upserts = new Map<string, TreatmentRecord>();
            const deletes = new Set<string>(outgoing.treatments.deleteIds);
            for (const record of outgoing.treatments.upsert) upserts.set(record.id, record);
            for (const id of outgoing.treatments.deleteIds) upserts.delete(id);
            for (const record of current.treatments.upsert) {
              deletes.delete(record.id);
              upserts.set(record.id, record);
            }
            for (const id of current.treatments.deleteIds) {
              upserts.delete(id);
              deletes.add(id);
            }
            pendingActivityChangesRef.current.treatments = {
              upsert: [...upserts.values()],
              deleteIds: [...deletes],
            };
          } else {
            const upserts = new Map<string, PaymentRecord>();
            const deletes = new Set<string>(outgoing.payments.deleteIds);
            for (const record of outgoing.payments.upsert) upserts.set(record.id, record);
            for (const id of outgoing.payments.deleteIds) upserts.delete(id);
            for (const record of current.payments.upsert) {
              deletes.delete(record.id);
              upserts.set(record.id, record);
            }
            for (const id of current.payments.deleteIds) {
              upserts.delete(id);
              deletes.add(id);
            }
            pendingActivityChangesRef.current.payments = {
              upsert: [...upserts.values()],
              deleteIds: [...deletes],
            };
          }
        }
      });
      return;
    }
    if (Object.keys(orderedChanges).length) {
      saveManyToStorage(orderedChanges, success => {
        if (!success) {
          requeuePatientChanges();
          requeueInsuranceReceiptChanges();
          requeueExpenseChanges();
          requeueAuditChanges();
          requeueInventoryTransactionChanges();
        } else {
          if (pendingExpenseChangesRef.current.length > 0) setExpenses(previous => [...previous]);
          if (pendingAuditChangesRef.current.length > 0) setAuditLogs(previous => [...previous]);
          completeInventoryTransactionWrite();
        }
      });
    }
  }, [
    canExposeClinicData, currentUser, users, clinicIdentity, patients, appointments, treatments, payments, installmentPlans,
    insurers, tariffs, claims, insuranceReceipts, expenses, staffList, shifts, doctorCommissionPayments, doctorPayrollPayments, inventory, inventoryTransactions,
    configurableOptions, featureFlags, auditLogs, workDay,
  ]);

  // Migrate legacy commission settlements without hydrating the complete expense ledger.
  // This IPC requires an authenticated storage session. Never run it during login or
  // mandatory recovery enrollment; retry automatically after the manager completes enrollment.
  useEffect(() => {
    if (!canExposeClinicData || currentUser?.role !== 'manager') return;
    const migrationIds = doctorCommissionPayments.map(payment => `exp_commission_${payment.id}`);
    const signature = migrationIds.join('|');
    if (!signature || signature === commissionExpenseMigrationSignatureRef.current) return;
    let active = true;
    const migrate = async () => {
      let knownExpenseIds = new Set(expensesRef.current.map(expense => expense.id));
      if (isPackagedDesktopRuntime()) {
        const storage = window.clinicStorage;
        if (!storage?.getExistingExpenseIds) throw new Error('بررسی شناسه هزینه‌های مهاجرتی در SQLite در دسترس نیست.');
        knownExpenseIds = new Set<string>();
        for (let offset = 0; offset < migrationIds.length; offset += 500) {
          const existingIds = await storage.getExistingExpenseIds(migrationIds.slice(offset, offset + 500));
          existingIds.forEach(id => knownExpenseIds.add(id));
          if (!active) return;
        }
      }
      const migratedExpenses = doctorCommissionPayments
        .filter(payment => !knownExpenseIds.has(`exp_commission_${payment.id}`))
        .map((payment): ExpenseRecord => ({
          id: `exp_commission_${payment.id}`,
          dateJalali: payment.paidAtJalali.split(' - ')[0] || getCurrentJalaliDate(),
          category: 'تسویه کارانه پزشکان',
          amount: payment.amount,
          method: payment.method || 'روش پرداخت ثبت نشده (سوابق قدیمی)',
          description: `پرداخت کارانه ${payment.doctorName} برای دوره ${payment.periodKey} (مهاجرت سوابق)`,
          createdBy: payment.paidBy || 'سیستم',
        }));
      if (!active) return;
      commissionExpenseMigrationSignatureRef.current = signature;
      if (migratedExpenses.length) {
        const queued = new Map(pendingExpenseChangesRef.current.map(expense => [expense.id, expense]));
        for (const expense of migratedExpenses) queued.set(expense.id, expense);
        pendingExpenseChangesRef.current = [...queued.values()];
        setExpenses(previous => {
          const currentIds = new Set(previous.map(expense => expense.id));
          const additions = migratedExpenses.filter(expense => !currentIds.has(expense.id));
          return [...additions, ...previous].slice(0, isPackagedDesktopRuntime() ? 200 : Number.MAX_SAFE_INTEGER);
        });
      }
    };
    migrate().catch(error => {
      console.error('Could not verify legacy commission expenses in SQLite:', error);
    });
    return () => { active = false; };
  }, [canExposeClinicData, doctorCommissionPayments, currentUser?.id, currentUser?.role]);

  // Helper for audit logging
  const logAuditEvent = (
    module: string,
    action: string,
    details?: string,
    target?: string,
    outcome: 'success' | 'failure' = 'success',
    reason?: string
  ) => {
    const newLog: AuditLog = {
      id: createRecordId('log'),
      timestampJalali: `${getCurrentJalaliDate()} - ${getCurrentTehranTime()}`,
      actorId: currentUser ? currentUser.id : 'system',
      actorName: currentUser ? currentUser.fullName : 'سیستم',
      module,
      action,
      target,
      details,
      outcome,
      reason,
    };
    setAuditLogs((prev) => [newLog, ...prev].slice(0, 200));
  };

  // Enforce permissions at the data layer; hiding a button is not authorization.
  const requirePermission = (permission: Permission, module: string, action: string): boolean => {
    if (canExposeClinicData && hasPermission(currentUser, permission)) return true;
    logAuditEvent(module, 'رد عملیات فاقد مجوز', `مجوز «${permission}» برای ${action} وجود ندارد.`, undefined, 'failure');
    return false;
  };


  const requireAnyPermission = (permissions: Permission[], module: string, action: string): boolean => {
    if (canExposeClinicData && (currentUser?.role === 'manager' || permissions.some(permission => hasPermission(currentUser, permission)))) return true;
    logAuditEvent(module, 'رد عملیات فاقد مجوز', `یکی از مجوزهای لازم برای ${action} وجود ندارد.`, undefined, 'failure');
    return false;
  };

  const requireInsuranceActionPermission = (permission: 'submit_insurance_claims' | 'approve_insurance' | 'receive_insurance_payments', module: string, action: string): boolean => {
    if (canExposeClinicData && hasPermission(currentUser, permission)) return true;
    logAuditEvent(module, 'رد عملیات فاقد مجوز', `مجوز «${permission}» برای ${action} وجود ندارد.`, undefined, 'failure');
    return false;
  };

  // Login handler
  const login = async (username: string, password: string): Promise<boolean> => {
    if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || password.length > 128) return false;
    if (isPackagedDesktopRuntime()) {
      try {
        const authenticatedUser = await (window as any).clinicAuth.login({ username, password });
        try { setSecurityStatus(window.clinicAuth?.securityStatus?.() || null); } catch { /* retain last known state */ }
        if (!authenticatedUser) return false;
        // The authenticated reload hydrates the records only after the main process has granted this renderer a session.
        window.location.reload();
        return true;
      } catch (error) { console.error('Secure sign-in failed:', error); return false; }
    }
    if (hasStorageReadFailure || hasStorageWriteFailure) return false;
    const normalizedUsername = username.trim().toLowerCase();
    const user = users.find((candidate) => candidate.username.toLowerCase() === normalizedUsername && candidate.isActive);
    if (user && await verifyPassword(password, user.passwordHash)) { setCurrentUser(user); return true; }
    return false;
  };

  const getPendingRecoveryCode = async (): Promise<{ code: string; exported: boolean }> => {
    if (!isPackagedDesktopRuntime()) throw new Error('کد بازیابی فقط در نسخه دسکتاپ امن قابل دریافت است.');
    const result = await (window as any).clinicAuth.getPendingRecoveryCode();
    if (!result?.ok || typeof result.code !== 'string') throw new Error('دریافت کد بازیابی مطب ناموفق بود.');
    return { code: result.code, exported: result.exported === true };
  };

  const exportRecoveryFile = async (): Promise<{ success: boolean; canceled?: boolean; path?: string; message?: string }> => {
    if (!currentUser || currentUser.role !== 'manager') return { success: false, message: 'فقط مدیر اصلی مطب می‌تواند فایل بازیابی را ذخیره کند.' };
    try {
      const result = await (window as any).clinicAuth.exportRecoveryFile();
      if (result?.canceled) return { success: false, canceled: true };
      if (!result?.ok || typeof result.path !== 'string') return { success: false, message: 'ذخیره فایل بازیابی تأیید نشد.' };
      return { success: true, path: result.path };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'ذخیره فایل بازیابی ناموفق بود.' };
    }
  };

  const confirmRecoveryCode = async (code: string): Promise<{ success: boolean; message: string }> => {
    if (!currentUser || currentUser.role !== 'manager') return { success: false, message: 'فقط مدیر اصلی مطب می‌تواند کد بازیابی را تأیید کند.' };
    if (typeof code !== 'string' || !code.trim()) return { success: false, message: 'کد بازیابی را وارد کنید.' };
    try {
      await (window as any).clinicAuth.confirmRecoveryCode({ code });
      setRecoveryEnrollmentRequired(false);
      // A save rejected solely because enrollment was pending must not mask the enrollment
      // screen or remain as a stale blocker after the main process confirms completion.
      setStorageOperationError(null);
      return { success: true, message: 'کد بازیابی تأیید شد؛ راه‌اندازی امن کامل است.' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'تأیید کد بازیابی ناموفق بود.' };
    }
  };

  const startClinicRecoveryCodeRotation = async (currentCode: string): Promise<{ success: boolean; message: string }> => {
    if (!currentUser || currentUser.role !== 'manager') {
      return { success: false, message: 'فقط مدیر اصلی مطب می‌تواند کد بازیابی را تعویض کند.' };
    }
    if (!isPackagedDesktopRuntime()) {
      return { success: false, message: 'تعویض کد بازیابی فقط در نسخه دسکتاپ امن در دسترس است.' };
    }
    if (typeof currentCode !== 'string' || !currentCode.trim()) {
      return { success: false, message: 'کد بازیابی فعلی را وارد کنید.' };
    }
    try {
      const result = await (window as any).clinicAuth.startRecoveryCodeRotation({ currentCode });
      if (!result?.ok) return { success: false, message: 'شروع تعویض کد بازیابی تأیید نشد.' };
      setRecoveryEnrollmentRequired(true);
      return { success: true, message: 'کد جدید ساخته شد؛ کد قبلی تا ذخیره فایل آفلاین جدید و تأیید آن معتبر می‌ماند.' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'تعویض کد بازیابی شروع نشد؛ کد قبلی حفظ شد.' };
    }
  };

  const exportClinicTransferPackage = async (): Promise<{ success: boolean; canceled?: boolean; message?: string }> => {
    if (!currentUser || currentUser.role !== 'manager') {
      return { success: false, message: 'فقط مدیر اصلی مطب می‌تواند بسته انتقال بسازد.' };
    }
    if (!isPackagedDesktopRuntime()) return { success: false, message: 'انتقال دیتابیس فقط در نسخه دسکتاپ امن در دسترس است.' };
    try {
      const result = await (window as any).clinicAuth.exportClinicTransferPackage();
      if (result?.canceled) return { success: false, canceled: true };
      if (!result?.ok) return { success: false, message: 'ساخت بسته انتقال تأیید نشد.' };
      return { success: true, message: 'بسته انتقال رمزگذاری‌شده ساخته و هش تمام فایل‌های آن بررسی شد. کد بازیابی را جداگانه نگهداری کنید.' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'ساخت بسته انتقال ناموفق بود.' };
    }
  };

  const importClinicTransferPackage = async (recoveryCode: string): Promise<{ success: boolean; canceled?: boolean; message?: string }> => {
    if (!isPackagedDesktopRuntime()) return { success: false, message: 'انتقال دیتابیس فقط در نسخه دسکتاپ امن در دسترس است.' };
    if (typeof recoveryCode !== 'string' || !recoveryCode.trim()) {
      return { success: false, message: 'کد بازیابی اختصاصی مطب را وارد کنید.' };
    }
    try {
      const result = await (window as any).clinicAuth.importClinicTransferPackage({ recoveryCode });
      if (result?.canceled) return { success: false, canceled: true };
      if (!result?.ok) return { success: false, message: 'انتقال دیتابیس تأیید نشد.' };
      return { success: true, message: 'اطلاعات مطب با کلید اصلی بازیابی و روی این ویندوز نصب شد؛ برنامه دوباره راه‌اندازی می‌شود.' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'انتقال اطلاعات مطب ناموفق بود؛ فایل‌های قبلی حفظ شدند.' };
    }
  };

  const recoverManagerPassword = async (input: {
    username: string; recoveryCode: string; newPassword: string; confirmPassword: string;
  }): Promise<{ success: boolean; message: string }> => {
    if (!isPackagedDesktopRuntime()) return { success: false, message: 'بازیابی رمز فقط در نسخه دسکتاپ امن پشتیبانی می‌شود.' };
    if (recoveryEnrollmentRequired !== false) return {
      success: false,
      message: 'کد بازیابی این مطب هنوز ثبت و تأیید نشده است. برای جلوگیری از خطر اطلاعات، بازنشانی رمز در این وضعیت مجاز نیست.',
    };
    if (typeof input.username !== 'string' || !input.username.trim() ||
        typeof input.recoveryCode !== 'string' || !input.recoveryCode.trim() ||
        typeof input.newPassword !== 'string' || input.newPassword.length < 5 || input.newPassword.length > 128 ||
        input.newPassword !== input.confirmPassword) {
      return { success: false, message: 'نام کاربری، کد بازیابی یا رمز جدید معتبر نیست.' };
    }
    try {
      await (window as any).clinicAuth.recoverManagerPassword({
        username: input.username,
        recoveryCode: input.recoveryCode,
        newPassword: input.newPassword,
      });
      return { success: true, message: 'رمز مدیر با موفقیت تغییر کرد. اطلاعات مطب حفظ شده و نسخه پشتیبان هم ایجاد شد؛ اکنون با رمز جدید وارد شوید.' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'بازیابی رمز مدیر ناموفق بود؛ اطلاعات مطب تغییر نکرد.' };
    }
  };

  const exportManagerRecoverySupportRequest = async (): Promise<{ success: boolean; canceled?: boolean; path?: string; message?: string }> => {
    if (!isPackagedDesktopRuntime()) return { success: false, message: 'درخواست بازیابی پشتیبانی فقط در نسخه دسکتاپ امن در دسترس است.' };
    try {
      const result = await (window as any).clinicAuth.exportManagerRecoverySupportRequest();
      if (result?.canceled) return { success: false, canceled: true };
      if (!result?.ok || typeof result.path !== 'string') return { success: false, message: 'ذخیره درخواست پشتیبانی تأیید نشد.' };
      return { success: true, path: result.path };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'ساخت درخواست پشتیبانی ناموفق بود.' };
    }
  };

  const recoverManagerPasswordWithSupport = async (input: {
    username: string; newPassword: string; confirmPassword: string;
  }): Promise<{ success: boolean; message: string }> => {
    if (!isPackagedDesktopRuntime()) return { success: false, message: 'بازیابی پشتیبانی فقط در نسخه دسکتاپ امن در دسترس است.' };
    if (!input.username.trim() || input.newPassword.length < 5 || input.newPassword.length > 128 ||
        input.newPassword !== input.confirmPassword) return { success: false, message: 'نام کاربری یا رمز جدید معتبر نیست.' };
    try {
      await (window as any).clinicAuth.recoverManagerPasswordWithSupport({
        username: input.username, newPassword: input.newPassword,
      });
      return { success: true, message: 'رمز مدیر با مجوز یک‌بارمصرف پشتیبانی تغییر کرد. اطلاعات مطب حفظ شده و نسخه پشتیبان ایجاد شد.' };
    } catch (error) {
      return { success: false, message: error instanceof Error ? error.message : 'بازیابی پشتیبانی ناموفق بود؛ اطلاعات مطب تغییر نکرد.' };
    }
  };

  const changeOwnPassword = async (currentPassword: string, newPassword: string, confirmPassword: string): Promise<{ success: boolean; message: string }> => {
    if (!currentUser) return { success: false, message: 'نشست کاربری معتبر نیست؛ دوباره وارد شوید.' };
    const policyError = validatePasswordChange(currentPassword, newPassword, confirmPassword);
    if (policyError) return { success: false, message: policyError };
    if (isPackagedDesktopRuntime()) {
      try {
        await (window as any).clinicAuth.changePassword({ currentPassword, newPassword, confirmPassword });
        // Recreate the renderer state only after the main process has lifted the mandatory-password gate.
        window.location.reload();
        return { success: true, message: 'رمز عبور با موفقیت تغییر کرد.' };
      } catch (error) { return { success: false, message: error instanceof Error ? error.message : 'تغییر رمز عبور ناموفق بود.' }; }
    }
    if (!await verifyPassword(currentPassword, currentUser.passwordHash)) return { success: false, message: 'رمز عبور فعلی صحیح نیست.' };
    const updatedUser: User = { ...currentUser, passwordHash: await hashPassword(newPassword), mustChangePassword: false };
    setUsers(previous => previous.map(user => user.id === updatedUser.id ? updatedUser : user));
    setCurrentUser(updatedUser);
    return { success: true, message: 'رمز عبور با موفقیت تغییر کرد.' };
  };

  // Logout handler (Clears session & patient context - Section 13.3)
  const logout = () => {
    if (isPackagedDesktopRuntime()) {
      (window as any).clinicAuth?.logout?.();
      window.location.reload();
      return;
    }
    if (currentUser) logAuditEvent('احراز هویت', 'خروج از سیستم', `کاربر ${currentUser.fullName} از حساب خود خارج شد`);
    setCurrentUser(null);
    setActivePatient(null);
    setActiveReferralLetterId(null);
    setActiveModule('dashboard');
  };

  const initializeFirstManager = async (data: { username: string; fullName: string; password: string }): Promise<{ success: boolean; message?: string }> => {
    const genericFailure = 'ساخت حساب مدیر انجام نشد. وضعیت ذخیره‌سازی را بررسی کنید یا برنامه را دوباره راه‌اندازی کنید.';
    // A confirmed empty install may create its first manager. The legacy software-support
    // route remains available only to an authenticated support session; the main process
    // independently enforces that session before replacing the bootstrap account.
    const supportSetupAllowed = currentUser?.role === 'software_support';
    if (isPackagedDesktopRuntime() && authBootstrapStatus !== 'first-run' && !supportSetupAllowed) {
      return { success: false, message: 'این پایگاه داده برای راه‌اندازی مدیر جدید تأیید نشده است؛ برای حفظ اطلاعات، عملیات متوقف شد.' };
    }
    if (hasStorageReadFailure || hasStorageWriteFailure || firstManagerInitializationInProgress) {
      return { success: false, message: 'ذخیره‌سازی امن آماده نیست یا عملیات دیگری در حال انجام است؛ اطلاعات موجود تغییر نکرد.' };
    }
    firstManagerInitializationInProgress = true;
    try {
      if (isPackagedDesktopRuntime()) {
        const manager = await (window as any).clinicAuth.setup({ username: data.username, fullName: data.fullName, password: data.password });
        if (!manager) return { success: false, message: genericFailure };
        // The main process has already created the account and authenticated this renderer.
        // Keep that session alive instead of reloading and discarding it.
        // Re-read the complete persisted user record, including its password hash,
        // so the renderer never writes a redacted public user over the secure database.
        setUsers(loadFromStorage<User[]>('users', []));
        setCurrentUser(manager as User);
        setAuthBootstrapStatus('login');
        return { success: true };
      }
      if (users.length !== 0) return { success: false, message: 'حساب کاربری از قبل وجود دارد؛ ابتدا وارد شوید.' };
      const permissions: Permission[] = [
        'view_dashboard', 'view_patients', 'view_all_patients', 'view_national_id', 'create_patients', 'edit_patients',
        'view_financial_balance', 'view_appointments', 'create_appointments', 'edit_appointments',
        'cancel_appointments', 'view_treatments', 'create_treatments', 'edit_treatments', 'view_payments', 'create_payments',
        'manage_installments', 'manage_installments_restricted', 'view_accounting', 'manage_expenses', 'settle_doctors',
        'view_insurance', 'manage_tariffs', 'view_staff', 'manage_shifts', 'manage_staff', 'view_inventory', 'manage_inventory',
        'view_reports', 'print_documents', 'manage_settings', 'manage_features', 'view_audit', 'close_workday',
      ];
      const passwordHash = await hashPassword(data.password);
      const firstManager: User = {
        id: createRecordId('usr_manager'), username: data.username.trim().toLowerCase(), fullName: data.fullName.trim(),
        role: 'manager', roleTitle: 'مدیر مطب', permissions, isActive: true, passwordHash, mustChangePassword: false,
      };
      localStorage.setItem('saadat_users', JSON.stringify([firstManager]));
      setUsers([firstManager]); setCurrentUser(firstManager);
      setAuthBootstrapStatus('login');
      return { success: true };
    } catch (error) {
      console.error('Initial manager setup failed:', error);
      const rawMessage = error instanceof Error ? error.message : '';
      const message = rawMessage.includes('اطلاعات قبلی')
        ? 'این پایگاه داده شامل اطلاعات قبلی مطب است. ساخت مدیر جدید روی آن مجاز نیست؛ نسخه پشتیبان معتبر را از بخش بازیابی وارد کنید.'
        : rawMessage.includes('راه‌اندازی مدیر فقط')
          ? 'این نصب قبلاً راه‌اندازی شده است و ساخت مدیر جدید مجاز نیست. با حساب موجود وارد شوید یا نسخه پشتیبان معتبر را بازیابی کنید.'
          : rawMessage.includes('قفل امنیتی')
            ? rawMessage
            : genericFailure;
      return { success: false, message };
    } finally {
      firstManagerInitializationInProgress = false;
    }
  };

  const addUser = async (userData: Omit<User, 'id' | 'passwordHash'> & { password: string }): Promise<Omit<User, 'passwordHash'> | null> => {
    if (!canExposeClinicData || !currentUser || currentUser.role !== 'manager') return null;
    const username = userData.username.trim().toLowerCase();
    const fullName = userData.fullName.trim();
    const linkedStaff = staffListRef.current.find((member) => member.id === userData.staffId && member.status === 'active' && member.role === userData.role);
    const normalizedFullName = fullName.toLocaleLowerCase('fa-IR');
    const allowedRoles = ['receptionist', 'doctor', 'insurance_manager', 'assistant', 'accountant', 'tech_admin'];
    if (!allowedRoles.includes(userData.role) || !linkedStaff || linkedStaff.fullName.trim().toLocaleLowerCase('fa-IR') !== normalizedFullName ||
        !Array.isArray(userData.permissions) || userData.permissions.some((permission) => !canAssignPermission(permission, userData.role)) ||
        !hasCompletePermissionTreeSelection(userData.permissions) ||
        new Set(userData.permissions).size !== userData.permissions.length ||
        users.some((user) => user.staffId === userData.staffId) ||
        !/^[a-zA-Z0-9._-]{3,32}$/.test(username) || !fullName || userData.password.length < 5 || userData.password.length > 128 ||
        users.some((user) => user.username.trim().toLowerCase() === username)) {
      logAuditEvent('مدیریت کاربران', 'رد تعریف کاربر', 'اطلاعات کاربر نامعتبر یا نام کاربری تکراری است.', undefined, 'failure');
      return null;
    }
    try {
      if (isPackagedDesktopRuntime()) {
        const created = await (window as any).clinicAuth.createUser({
          username, fullName, role: userData.role, roleTitle: userData.roleTitle,
          staffId: userData.staffId, permissions: userData.permissions, password: userData.password,
        });
        setUsers(previous => [...previous, created]);
        logAuditEvent('مدیریت کاربران', 'تعریف کاربر جدید', `حساب کاربری جدید با نقش ${created.roleTitle} ایجاد شد.`);
        return created;
      }
      const { password, ...details } = userData;
      const newUser: User = { ...details, username, fullName, permissionSchemaVersion: CURRENT_PERMISSION_SCHEMA_VERSION, passwordHash: await hashPassword(password), mustChangePassword: true, id: createRecordId('usr') };
      setUsers(previous => [...previous, newUser]);
      logAuditEvent('مدیریت کاربران', 'تعریف کاربر جدید', `حساب کاربری جدید با نقش ${newUser.roleTitle} ایجاد شد.`);
      return sanitizeUserForClient(newUser);
    } catch (error) {
      console.error('User creation failed:', error);
      return null;
    }
  };

  const updateUser = (userId: string, updates: Pick<User, 'isActive'>): boolean => {
    if (!canExposeClinicData || !currentUser || currentUser.role !== 'manager' || typeof updates.isActive !== 'boolean') return false;
    const target = users.find((user) => user.id === userId);
    if (!target || userId === currentUser.id) return false;
    if (target.role === 'manager' && updates.isActive === false &&
        users.filter((user) => user.role === 'manager' && user.isActive).length <= 1) {
      logAuditEvent('مدیریت کاربران', 'رد غیرفعال‌سازی مدیر آخر', 'حداقل یک حساب مدیر فعال باید باقی بماند.', userId, 'failure');
      return false;
    }
    setUsers((prev) => prev.map((user) => user.id === userId ? { ...user, isActive: updates.isActive } : user));
    logAuditEvent('مدیریت کاربران', updates.isActive ? 'فعال‌سازی حساب کاربری' : 'غیرفعال‌سازی حساب کاربری', 'وضعیت ورود حساب کاربری تغییر کرد.', userId);
    return true;
  };

  const updateOwnToothNumberDisplay = (display: ToothNumberDisplay): boolean => {
    if (!canExposeClinicData || !currentUser || !hasPermission(currentUser, 'change_tooth_number_display') || (display !== 'fdi' && display !== 'palmer')) return false;
    const storedUser = users.find((user) => user.id === currentUser.id);
    if (!storedUser) return false;
    if (storedUser.toothNumberDisplay === display) {
      if (currentUser.toothNumberDisplay !== display) {
        setCurrentUser({ ...currentUser, toothNumberDisplay: display });
      }
      return true;
    }

    if (isPackagedDesktopRuntime()) {
      try {
        if (!window.clinicStorage?.setOwnToothNumberDisplay) return false;
        window.clinicStorage.setOwnToothNumberDisplay(display);
      } catch (error) {
        console.error('Could not save the signed-in user tooth-number preference:', error);
        return false;
      }
    } else {
      setUsers((previous) => previous.map((user) =>
        user.id === currentUser.id ? { ...user, toothNumberDisplay: display } : user
      ));
    }

    setCurrentUser({ ...currentUser, toothNumberDisplay: display });
    return true;
  };

  const resetUserPassword = async (userId: string, newPassword: string): Promise<boolean> => {
    if (!canExposeClinicData || !currentUser || currentUser.role !== 'manager' || userId === currentUser.id || newPassword.length < 5 || newPassword.length > 128) return false;
    const target = users.find((user) => user.id === userId);
    if (!target || target.role === 'manager') return false;
    try {
      if (isPackagedDesktopRuntime()) {
        await (window as any).clinicAuth.resetUserPassword({ userId, newPassword });
        setUsers(previous => previous.map(user => user.id === userId ? { ...user, mustChangePassword: true } : user));
      } else {
        const passwordHash = await hashPassword(newPassword);
        setUsers(previous => previous.map(user => user.id === userId ? { ...user, passwordHash, mustChangePassword: true } : user));
      }
      logAuditEvent('امنیت حساب', 'بازنشانی رمز عبور کاربر', `مدیر رمز عبور حساب ${target.username} را بازنشانی کرد؛ تغییر رمز در ورود بعدی الزامی است.`, userId);
      return true;
    } catch (error) { console.error('User password reset failed:', error); return false; }
  };

  const updateUserPermissions = (userId: string, permissions: User['permissions']): boolean => {
    if (!canExposeClinicData || !currentUser || currentUser.role !== 'manager' || userId === currentUser.id) return false;
    const target = users.find((user) => user.id === userId);
    if (!target || target.role === 'manager') return false;
    if (!Array.isArray(permissions) || permissions.some((permission) => !canAssignPermission(permission, target.role)) ||
        !hasCompletePermissionTreeSelection(permissions)) {
      logAuditEvent('مدیریت کاربران', 'رد فهرست مجوز نامعتبر', 'فهرست مجوزها شامل شناسه ناشناخته، غیرقابل واگذاری یا غیرفعال در این نسخه بود.', userId, 'failure');
      return false;
    }
    const uniquePermissions = normalizePermissionTreeSelection([...new Set(permissions)]);
    setUsers((prev) => prev.map((user) => user.id === userId ? { ...user, permissions: uniquePermissions, permissionSchemaVersion: CURRENT_PERMISSION_SCHEMA_VERSION } : user));
    logAuditEvent('مدیریت کاربران', 'ویرایش مجوزها', 'مجوزهای حساب کاربری تغییر کرد.', userId);
    return true;
  };

  const updateClinicIdentity = (newIdentity: Partial<ClinicIdentity>) => {
    if (!requirePermission('manage_settings', 'تنظیمات', 'ویرایش هویت مطب')) return;
    setClinicIdentity((prev) => ({ ...prev, ...newIdentity }));
    logAuditEvent('تنظیمات', 'ویرایش هویت مطب', 'اطلاعات هویت مطب و تنظیمات کلینیک تغییر کرد');
  };

  const projectPatient = (patient: Patient): Patient => redactPatientForPermission(currentUser, patient);
  const canEditPatientFormData = Boolean(currentUser &&
    hasPermission(currentUser, 'access_patients_page') &&
    hasPermission(currentUser, 'edit_patients'));
  const canDeletePatientFormData = Boolean(currentUser &&
    hasPermission(currentUser, 'access_patients_page') &&
    hasPermission(currentUser, 'delete_patients'));
  const canOpenPatientRecordData = Boolean(currentUser &&
    hasPermission(currentUser, 'access_patients_page') &&
    (hasPermission(currentUser, 'view_patients') || hasPermission(currentUser, 'open_patient_record') ||
      canEditPatientFormData || canDeletePatientFormData));
  const projectPatientDirectoryRow = (patient: Patient): Patient => {
    const safePatient = projectPatient(patient);
    if (canOpenPatientRecordData) return safePatient;
    const canUseTreatmentPatientLookup = hasPermission(currentUser, 'access_treatments_page') &&
      (['create_treatments', 'edit_treatments', 'delete_treatments'] as const)
        .some(permission => hasPermission(currentUser, permission));
    if (canUseTreatmentPatientLookup) {
      return {
        id: safePatient.id,
        fileNumber: safePatient.fileNumber,
        firstName: safePatient.firstName,
        lastName: safePatient.lastName,
        primaryDoctorId: safePatient.primaryDoctorId,
        primaryDoctorName: safePatient.primaryDoctorName,
        isActive: safePatient.isActive,
        referralLetters: safePatient.referralLetters?.slice(-1),
      } as Patient;
    }
    if (canDeletePatientFormData) {
      return {
        id: safePatient.id,
        fileNumber: safePatient.fileNumber,
        firstName: safePatient.firstName,
        lastName: safePatient.lastName,
        isActive: safePatient.isActive,
      } as Patient;
    }
    return {
      id: safePatient.id,
      fileNumber: safePatient.fileNumber,
      nationalId: safePatient.nationalId,
      firstName: safePatient.firstName,
      lastName: safePatient.lastName,
      mobile: safePatient.mobile || '',
      primaryDoctorName: safePatient.primaryDoctorName,
      lastVisitJalali: safePatient.lastVisitJalali || '',
      isActive: safePatient.isActive,
    } as Patient;
  };

  // Patient search: multi-criteria search by National ID, File Number, First Name, Last Name, or Full Name (Rule 12.2 & 14.2)
  const searchPatients = (query: string): { found: boolean; patients: Patient[]; error?: string } => {
    const canSearchPatientRecords = canExposeClinicData && (
      (hasPermission(currentUser, 'access_patients_page') &&
        hasPermission(currentUser, 'view_patients') &&
        hasPermission(currentUser, 'view_patient_search')) ||
      (hasPermission(currentUser, 'access_patients_page') &&
        (hasPermission(currentUser, 'open_patient_record') ||
          hasPermission(currentUser, 'edit_patients') || hasPermission(currentUser, 'delete_patients'))) ||
      (hasPermission(currentUser, 'access_treatments_page') &&
        (hasPermission(currentUser, 'create_treatments') ||
          hasPermission(currentUser, 'edit_treatments') ||
          hasPermission(currentUser, 'delete_treatments')))
    );
    if (!canSearchPatientRecords) {
      logAuditEvent('پرونده بیماران', 'رد جستجوی بدون مجوز', 'این حساب مجوز مشاهده پرونده یا استفاده از ماژول وابسته به بیمار را ندارد.', undefined, 'failure');
      return { found: false, patients: [], error: 'دسترسی به جستجوی پرونده برای این حساب فعال نیست.' };
    }
    const rawCleaned = query.trim();
    if (!rawCleaned) {
      return { found: false, patients: [], error: 'لطفاً کد ملی، شماره پرونده، نام یا نام خانوادگی را وارد کنید.' };
    }
    const digitConverted = toEnglishDigits(rawCleaned);
    const normalizedQuery = normalizePersianText(rawCleaned);

    // 1. Try exact file number match
    const asFileNum = /^\d{1,6}$/.test(digitConverted) ? Number(digitConverted) : Number.NaN;
    if (Number.isSafeInteger(asFileNum) && asFileNum > 0) {
      const match = patients.filter((p) => p.fileNumber === asFileNum);
      if (match.length > 0) {
        logAuditEvent('پرونده بیماران', 'جستجوی پرونده', 'جستجو با شماره پرونده');
        return { found: true, patients: match.map(projectPatientDirectoryRow) };
      }
    }

    // 2. Try national ID match
    if (/^\d+$/.test(digitConverted) &&
        hasPermission(currentUser, 'view_patients') &&
        hasPermission(currentUser, 'view_national_id')) {
      const byNational = patients.filter((p) => toEnglishDigits(p.nationalId || '').includes(digitConverted));
      if (byNational.length > 0) {
        logAuditEvent('پرونده بیماران', 'جستجوی پرونده', 'جستجو با کد ملی؛ مقدار جستجو ثبت نشد', `یافت شده: ${byNational.length} مورد`);
        return { found: true, patients: byNational.map(projectPatientDirectoryRow) };
      }
    }

    // 3. Name, Last Name, or Full Name match with Persian normalization
    const byName = patients.filter((p) => {
      const normFirst = normalizePersianText(p.firstName);
      const normLast = normalizePersianText(p.lastName);
      const normFull = normalizePersianText(`${p.firstName} ${p.lastName}`);
      return (
        normFirst.includes(normalizedQuery) ||
        normLast.includes(normalizedQuery) ||
        normFull.includes(normalizedQuery)
      );
    });

    if (byName.length > 0) {
      logAuditEvent('پرونده بیماران', 'جستجوی نام بیمار', 'جستجو بر اساس نام؛ عبارت جستجو ثبت نشد', `یافت شده: ${byName.length} مورد`);
      return { found: true, patients: byName.map(projectPatientDirectoryRow) };
    }

    return { found: false, patients: [], error: 'پرونده‌ای با این مشخصات یافت نشد.' };
  };

  const searchPatient = (query: string): { found: boolean; patient?: Patient; error?: string } => {
    const res = searchPatients(query);
    if (res.patients.length === 1) {
      return { found: true, patient: res.patients[0] };
    }
    if (res.patients.length > 1) {
      return {
        found: false,
        error: 'چند پرونده با این عبارت پیدا شد. لطفاً نام و نام خانوادگی کامل یا شماره پرونده را وارد کنید.',
      };
    }
    return { found: false, error: res.error || 'پرونده‌ای یافت نشد.' };
  };



  const queryAppointments = useCallback(async (
    request: { dateStart: string; dateEnd: string; fileNumber?: number; doctorId?: string; excludeNonActionable?: boolean; limit?: number; offset?: number },
  ): Promise<{ records: Appointment[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryAppointments) {
      const page = await window.clinicStorage.queryAppointments(request);
      const records = parseStoredValue<Appointment[]>(page.value, [], 'appointment_page');
      return { records, total: page.total, hasMore: page.hasMore };
    }
    const start = normalizeJalaliDateKey(request.dateStart);
    const end = normalizeJalaliDateKey(request.dateEnd);
    let selected = appointments.filter(item =>
      item.isDeleted !== true &&
      normalizeJalaliDateKey(item.dateJalali) >= start &&
      normalizeJalaliDateKey(item.dateJalali) <= end &&
      (request.fileNumber === undefined || item.fileNumber === request.fileNumber) &&
      (!request.doctorId || item.doctorId === request.doctorId) &&
      (request.excludeNonActionable !== true || (item.status !== 'cancelled' && item.status !== 'done'))
    );
    selected = selected.sort((left, right) =>
      normalizeJalaliDateKey(left.dateJalali).localeCompare(normalizeJalaliDateKey(right.dateJalali)) ||
      toEnglishDigits(left.time).localeCompare(toEnglishDigits(right.time))
    );
    const offset = Math.max(0, request.offset ?? 0);
    const limit = Math.min(200, Math.max(1, request.limit ?? 100));
    const records = selected.slice(offset, offset + limit);
    return { records, total: selected.length, hasMore: offset + records.length < selected.length };
  }, [appointments]);

  const getAppointmentCountsByDate = useCallback(async (
    request: { dateStart: string; dateEnd: string },
  ): Promise<Array<{ dateJalali: string; count: number }>> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getAppointmentCountsByDate) {
      return window.clinicStorage.getAppointmentCountsByDate(request);
    }
    const grouped = new Map<string, number>();
    for (const appointment of appointments) {
      if (appointment.isDeleted || appointment.status === 'cancelled') continue;
      const dateJalali = normalizeJalaliDateKey(appointment.dateJalali);
      if (dateJalali < normalizeJalaliDateKey(request.dateStart) ||
          dateJalali > normalizeJalaliDateKey(request.dateEnd)) continue;
      grouped.set(dateJalali, (grouped.get(dateJalali) || 0) + 1);
    }
    return [...grouped.entries()].sort((left, right) => left[0].localeCompare(right[0]))
      .map(([dateJalali, count]) => ({ dateJalali, count }));
  }, [appointments]);

  const queryPatients = useCallback(async (
    options: { query?: string; limit?: number; offset?: number; includeInactive?: boolean } = {},
  ): Promise<{ records: Patient[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryPatients) {
      const result = await window.clinicStorage.queryPatients(options);
      const parsed = parseStoredValue<Patient[]>(result.value, [], 'patient_directory_page')
        .map(projectPatientDirectoryRow);
      return { records: parsed, total: result.total, hasMore: result.hasMore };
    }

    const query = (options.query || '').trim();
    const normalized = normalizePersianText(query);
    const numeric = toEnglishDigits(query);
    let selected = patients;
    if (query) {
      const fileNumber = /^\\d+$/.test(numeric) ? Number(numeric) : Number.NaN;
      const exactFileMatch = Number.isSafeInteger(fileNumber) && fileNumber > 0
        ? patients.filter(patient => patient.fileNumber === fileNumber)
        : [];
      if (exactFileMatch.length) selected = exactFileMatch;
      else if (/^\\d+$/.test(numeric)) {
        selected = patients.filter(patient =>
          toEnglishDigits(String(patient.nationalId || '')).startsWith(numeric) ||
          toEnglishDigits(String(patient.mobile || '')).startsWith(numeric) ||
          toEnglishDigits(String(patient.phone || '')).startsWith(numeric)
        );
      } else {
        selected = patients.filter(patient =>
          normalizePersianText(patient.firstName).startsWith(normalized) ||
          normalizePersianText(patient.lastName).startsWith(normalized) ||
          normalizePersianText(patient.firstName + ' ' + patient.lastName).startsWith(normalized)
        );
      }
    }
    if (options.includeInactive === false) selected = selected.filter(patient => patient.isActive !== false);
    const offset = Math.max(0, options.offset ?? 0);
    const limit = Math.min(100, Math.max(1, options.limit ?? 8));
    const records = selected.slice(offset, offset + limit).map(projectPatientDirectoryRow);
    return { records, total: selected.length, hasMore: offset + records.length < selected.length };
  }, [patients, currentUser]);

  const getPatientOrganizationOptions = useCallback(async (limit = 200): Promise<string[]> => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
      throw new Error('تعداد گزینه‌های سازمان معتبر نیست.');
    }
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientOrganizationOptions) {
      const result = await window.clinicStorage.getPatientOrganizationOptions({ limit });
      const values = parseStoredValue<unknown>(result.value, [], 'patient_organization_options');
      if (!Array.isArray(values) || values.some(value => typeof value !== 'string')) {
        throw new Error('فهرست گزینه‌های سازمان معتبر نیست.');
      }
      return values;
    }
    return [...new Set(patients.map(patient => patient.organizationName?.trim() || '').filter(Boolean))]
      .sort((left, right) => left.localeCompare(right, 'fa'))
      .slice(0, limit);
  }, [patients]);

  // Add Patient (Auto sequential fileNumber, unique nationalId)
  const addPatient = (patientData: Omit<Patient, 'id' | 'fileNumber' | 'registrationDateJalali' | 'lastVisitJalali' | 'balance' | 'isActive'>): Patient | null => {
    if (!hasPermission(currentUser, 'access_patients_page') ||
        !requirePermission('create_patients', 'پرونده بیماران', 'ایجاد پرونده')) return null;
    const normalizedNationalId = toEnglishDigits(String(patientData.nationalId || '')).trim();
    if (!isValidIranianNationalId(normalizedNationalId)) {
      logAuditEvent('پرونده بیماران', 'رد ثبت کد ملی نامعتبر', 'کد ملی باید ۱۰ رقم معتبر باشد؛ مقدار واردشده ثبت نشد.', undefined, 'failure');
      return null;
    }
    let duplicateNationalId = false;
    let newFileNo: number;
    try {
      if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientCreationMetadataSync) {
        const metadata = window.clinicStorage.getPatientCreationMetadataSync(normalizedNationalId);
        duplicateNationalId = metadata.duplicateNationalId;
        newFileNo = metadata.nextFileNumber;
      } else {
        duplicateNationalId = patients.some((patient) =>
          toEnglishDigits(String(patient.nationalId || '')).trim() === normalizedNationalId
        );
        newFileNo = getNextPatientFileNumber(patients.map(patient => patient.fileNumber));
      }
    } catch (error) {
      logAuditEvent('پرونده بیماران', 'رد صدور شماره پرونده', error instanceof Error ? error.message : 'بررسی کد ملی یا شماره پرونده ناموفق بود.', undefined, 'failure');
      return null;
    }
    const primaryDoctor = staffList.find((member) =>
      member.id === patientData.primaryDoctorId && member.role === 'doctor' && member.status === 'active'
    );

    // Enforce mandatory identity and contact fields at the data layer, not only in the React form.
    const requiredFieldError = validatePatientRequiredFields(patientData);
    if (requiredFieldError || !primaryDoctor) {
      logAuditEvent('پرونده بیماران', 'رد پرونده ناقص', requiredFieldError || 'پزشک معالج باید فعال و معتبر باشد.', undefined, 'failure');
      return null;
    }
    if (duplicateNationalId) {
      logAuditEvent('پرونده بیماران', 'رد ثبت پرونده تکراری', 'کد ملی تکراری است؛ مقدار آن در گزارش ثبت نشد');
      return null;
    }

    const permittedPatientData = filterPatientCreationFieldsByPermission(currentUser, patientData);
    const newPatient: Patient = {
      ...permittedPatientData,
      nationalId: normalizedNationalId,
      primaryDoctorName: primaryDoctor.fullName,
      id: createRecordId('p'),
      fileNumber: newFileNo,
      registrationDateJalali: getCurrentJalaliDate(),
      lastVisitJalali: getCurrentJalaliDate(),
      balance: 0,
      isActive: true,
    };

    setPatients((prev) => [newPatient, ...prev]);
    // Select the canonical record directly here. A UI round-trip through
    // selectActivePatient can observe the pre-update patients snapshot and
    // incorrectly clear a record created in this same event.
    setActivePatient(newPatient);
    logAuditEvent('پرونده بیماران', 'ثبت پرونده جدید', 'پرونده بیمار جدید ثبت شد', `پرونده ${newFileNo}`);
    return projectPatient(newPatient);
  };

  const updatePatient = (patientId: string, updates: Partial<Patient>): boolean => {
    const updateKeys = Object.keys(updates);
    const softDeleteOnly = updateKeys.length === 1 && updates.isActive === false;
    const canOpenForPatientEdit = hasPermission(currentUser, 'access_patients_page') &&
      (hasPermission(currentUser, 'open_patient_record') ||
        hasPermission(currentUser, 'view_patients') || hasPermission(currentUser, 'edit_patients'));
    const canArchivePatient = hasPermission(currentUser, 'access_patients_page') &&
      hasPermission(currentUser, 'delete_patients');
    if (!hasPermission(currentUser, 'access_patients_page') ||
        (softDeleteOnly ? !canArchivePatient : !canOpenForPatientEdit)) return false;
    const referralLettersOnly = updateKeys.length === 1 && Object.prototype.hasOwnProperty.call(updates, 'referralLetters');
    const medicalHistoryFields = new Set(['drugAllergies', 'chronicDiseases', 'currentMedications', 'imagingHandedToReception']);
    const medicalHistoryOnly = updateKeys.length > 0 && updateKeys.every(field => medicalHistoryFields.has(field));
    const dentalChartOnly = updateKeys.length === 1 && Object.prototype.hasOwnProperty.call(updates, 'dentalChart');
    const hasDentalChartUpdate = Object.prototype.hasOwnProperty.call(updates, 'dentalChart');
    const hasReferralLetterUpdate = Object.prototype.hasOwnProperty.call(updates, 'referralLetters');
    const existingPatient = getPatientById(patientId);
    if ((hasReferralLetterUpdate && !referralLettersOnly) || (hasDentalChartUpdate && !dentalChartOnly)) return false;
    if (softDeleteOnly) {
      if (!requirePermission('delete_patients', 'پرونده بیماران', 'بایگانی پرونده')) return false;
    } else if (referralLettersOnly) {
      const previousLetters = existingPatient?.referralLetters ?? [];
      const nextLetters = Array.isArray(updates.referralLetters) ? updates.referralLetters : [];
      const materialFlags = ['preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived'] as const;
      const stripMaterialFlags = (value: object) => Object.fromEntries(
        Object.entries(value).filter(([field]) => !materialFlags.some((flag) => flag === field))
      );
      const materialOnlyUpdate = previousLetters.length === nextLetters.length && previousLetters.every((letter, index) => {
        const nextLetter = nextLetters[index];
        return Boolean(letter && nextLetter && letter.id === nextLetter.id &&
          JSON.stringify(stripMaterialFlags(letter)) === JSON.stringify(stripMaterialFlags(nextLetter)));
      });
      const canUpdateReferralMaterials = hasPermission(currentUser, 'submit_insurance_claims');
      if (!materialOnlyUpdate || !canUpdateReferralMaterials) {
        const previousIds = new Set(previousLetters.map(letter => letter.id));
        const nextIds = new Set(nextLetters.map(letter => letter.id));
        const addedCount = nextLetters.filter(letter => !previousIds.has(letter.id)).length;
        const removedCount = previousLetters.filter(letter => !nextIds.has(letter.id)).length;
        const permission = addedCount === 1 && removedCount === 0
          ? 'create_referral_letters'
          : removedCount === 1 && addedCount === 0
            ? 'delete_referral_letters'
            : 'edit_referral_letters';
        const actionLabel = permission === 'create_referral_letters'
          ? 'ثبت معرفی‌نامه'
          : permission === 'delete_referral_letters'
            ? 'حذف معرفی‌نامه'
            : 'ویرایش معرفی‌نامه';
        if (!requirePermission(permission, 'معرفی‌نامه بیمار', actionLabel)) return false;
      }
    } else if (medicalHistoryOnly) {
      if (!requirePermission('edit_patient_medical_history', 'سوابق پزشکی بیمار', 'ویرایش سوابق پزشکی')) return false;
    } else if (dentalChartOnly) {
      if (!requirePermission('edit_dental_chart', 'چارت دندان', 'ویرایش چارت دندان')) return false;
    } else {
      if (!requirePermission('edit_patients', 'پرونده بیماران', 'ویرایش پرونده')) return false;
    }
    if (!existingPatient || !existingPatient.isActive) return false;
    const editableFields: (keyof Patient)[] = [
      'isActive', 'nationalId', 'firstName', 'lastName', 'fatherName', 'birthDateJalali', 'gender',
      'phone', 'mobile', 'address', 'organizationName', 'job', 'education', 'maritalStatus', 'acquaintance',
      'referrer', 'primaryDoctorId', 'primaryDoctorName',
      'insuranceExpiry', 'referralLetters', 'dentalChart', 'drugAllergies', 'chronicDiseases', 'currentMedications',
      'imagingHandedToReception', 'notes',
    ];
    // Enforce field-level permissions even when a caller bypasses the visible form.
    const permittedUpdates = softDeleteOnly ? updates : filterPatientUpdatesByPermission(currentUser, updates);
    const normalizedUpdates = Object.fromEntries(
      editableFields.filter((field) => Object.prototype.hasOwnProperty.call(permittedUpdates, field))
        .map((field) => [field, permittedUpdates[field]])
    ) as Partial<Patient>;
    if (Object.keys(normalizedUpdates).length === 0) return false;
    if (normalizedUpdates.firstName !== undefined && !normalizedUpdates.firstName.trim()) return false;
    if (normalizedUpdates.lastName !== undefined && !normalizedUpdates.lastName.trim()) return false;
    if (normalizedUpdates.mobile !== undefined && !normalizedUpdates.mobile.trim()) return false;
    if (normalizedUpdates.gender !== undefined && !['', 'مرد', 'زن'].includes(normalizedUpdates.gender)) return false;
    if (normalizedUpdates.imagingHandedToReception !== undefined && typeof normalizedUpdates.imagingHandedToReception !== 'boolean') return false;
    if (normalizedUpdates.referralLetters !== undefined) {
      const previousLetters = existingPatient.referralLetters ?? [];
      const nextLetters = normalizedUpdates.referralLetters;
      const isValidFranchisePercent = (value: unknown): value is number =>
        typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
      const prefixIsPreserved = Array.isArray(nextLetters) && previousLetters.every((letter, index) =>
        JSON.stringify(letter) === JSON.stringify(nextLetters[index])
      );

      // New referral letters may only be appended; existing letters may only have their
      // own franchise percentage edited. Identity, insurer, dates and history stay immutable.
      if (Array.isArray(nextLetters) && nextLetters.length === previousLetters.length + 1 && prefixIsPreserved) {
        const appendedLetter = nextLetters[nextLetters.length - 1];
        const selectedInsurer = appendedLetter && insurers.find((insurer) => insurer.id === appendedLetter.insurerId && insurer.isActive);
        const normalizedNumber = typeof appendedLetter?.number === 'string' ? appendedLetter.number.trim() : '';
        const normalizedDate = typeof appendedLetter?.dateJalali === 'string' ? toEnglishDigits(appendedLetter.dateJalali.trim()) : '';
        if (!appendedLetter?.id || previousLetters.some((letter) => letter.id === appendedLetter.id) ||
            !selectedInsurer || !normalizedNumber || !isValidJalaliDate(normalizedDate) ||
            !isValidFranchisePercent(appendedLetter.franchisePercent) ||
            !Number.isSafeInteger(appendedLetter.insuranceCapAmount) || appendedLetter.insuranceCapAmount! <= 0) {
          logAuditEvent('پرونده بیماران', 'رد ثبت معرفی‌نامه نامعتبر', 'برای افزودن معرفی‌نامه باید بیمه فعال، شماره، تاریخ معتبر، فرانشیز صفر تا صد و سقف تعهد مثبت وارد شود.', `شناسه ${patientId}`, 'failure');
          return false;
        }
        normalizedUpdates.referralLetters = [
          ...previousLetters,
          {
            id: appendedLetter.id,
            insurerId: selectedInsurer.id,
            insurerName: selectedInsurer.name,
            number: normalizedNumber,
            dateJalali: normalizedDate,
            franchisePercent: appendedLetter.franchisePercent,
            insuranceCapAmount: appendedLetter.insuranceCapAmount,
            createdAtJalali: `${getCurrentJalaliDate()} - ${getCurrentTehranTime()}`,
          } satisfies PatientReferralLetter,
        ];
      } else if (Array.isArray(nextLetters) && nextLetters.length === previousLetters.length - 1) {
        const removedIndex = previousLetters.findIndex((letter, index) =>
          !nextLetters.some(nextLetter => nextLetter.id === letter.id)
        );
        const removalIsOnlyChange = removedIndex >= 0 && nextLetters.every((letter, index) =>
          JSON.stringify(letter) === JSON.stringify(previousLetters[index < removedIndex ? index : index + 1])
        );
        if (!removalIsOnlyChange) {
          logAuditEvent('پرونده بیماران', 'رد حذف معرفی‌نامه', 'فقط حذف یک معرفی‌نامه در هر عملیات مجاز است و سوابق دیگر باید بدون تغییر باقی بمانند.', `شناسه ${patientId}`, 'failure');
          return false;
        }
        normalizedUpdates.referralLetters = nextLetters;
      } else if (Array.isArray(nextLetters) && nextLetters.length === previousLetters.length) {
        const changedIndexes = previousLetters
          .map((letter, index) => JSON.stringify(letter) === JSON.stringify(nextLetters[index]) ? -1 : index)
          .filter((index) => index >= 0);
        if (changedIndexes.length !== 1) {
          logAuditEvent('پرونده بیماران', 'رد ویرایش معرفی‌نامه', 'فقط درصد فرانشیز یک معرفی‌نامه در هر بار قابل ویرایش است.', `شناسه ${patientId}`, 'failure');
          return false;
        }
        const changedIndex = changedIndexes[0];
        const previousLetter = previousLetters[changedIndex];
        const proposedLetter = nextLetters[changedIndex];
        const identityIsPreserved = proposedLetter.id === previousLetter.id &&
          proposedLetter.insurerId === previousLetter.insurerId &&
          proposedLetter.insurerName === previousLetter.insurerName &&
          proposedLetter.number === previousLetter.number &&
          proposedLetter.dateJalali === previousLetter.dateJalali &&
          proposedLetter.createdAtJalali === previousLetter.createdAtJalali;
        const franchiseChanged = proposedLetter.franchisePercent !== previousLetter.franchisePercent;
        const capChanged = proposedLetter.insuranceCapAmount !== previousLetter.insuranceCapAmount;
        const validUpdatedFranchise = !franchiseChanged || isValidFranchisePercent(proposedLetter.franchisePercent);
        const validUpdatedCap = !capChanged ||
          (Number.isSafeInteger(proposedLetter.insuranceCapAmount) && (proposedLetter.insuranceCapAmount ?? 0) > 0);
        const alreadyUsedInsuranceShare = capChanged
          ? getReferralInsuranceUsage(claims, getCachedTreatments(), previousLetter, existingPatient.fileNumber)
          : 0;
        const capCoversExistingClaims = !capChanged ||
          (alreadyUsedInsuranceShare !== null && (proposedLetter.insuranceCapAmount ?? 0) >= alreadyUsedInsuranceShare);
        if (!identityIsPreserved || (!franchiseChanged && !capChanged) || !validUpdatedFranchise || !validUpdatedCap || !capCoversExistingClaims) {
          logAuditEvent('پرونده بیماران', 'رد ویرایش مشخصات مالی معرفی‌نامه', 'مشخصات اصلی معرفی‌نامه قابل تغییر نیست؛ فرانشیز باید بین صفر تا صد باشد و سقف تعهد نباید از سهم بیمه خدمات ثبت‌شده کمتر باشد.', `شناسه ${patientId}`, 'failure');
          return false;
        }
        normalizedUpdates.referralLetters = previousLetters.map((letter, index) =>
          index === changedIndex
            ? {
                ...letter,
                ...(franchiseChanged ? { franchisePercent: proposedLetter.franchisePercent } : {}),
                ...(capChanged ? { insuranceCapAmount: proposedLetter.insuranceCapAmount } : {}),
              }
            : letter
        );
      } else {
        logAuditEvent('پرونده بیماران', 'رد تغییر سوابق معرفی‌نامه', 'معرفی‌نامه‌های قبلی فقط با مجوز مستقل حذف قابل حذف هستند؛ جابه‌جایی یا تغییر مشخصات اصلی مجاز نیست.', `شناسه ${patientId}`, 'failure');
        return false;
      }
    }
    if (normalizedUpdates.primaryDoctorId !== undefined) {
      const doctor = staffList.find((member) => member.id === normalizedUpdates.primaryDoctorId && member.role === 'doctor' && member.status === 'active');
      if (!doctor) return false;
      normalizedUpdates.primaryDoctorName = doctor.fullName;
    }
    const resultingPatient = { ...existingPatient, ...normalizedUpdates };
    const requiredFieldError = validatePatientRequiredFields(resultingPatient);
    if (requiredFieldError) {
      logAuditEvent('پرونده بیماران', 'رد ویرایش پرونده ناقص', requiredFieldError, `شناسه ${patientId}`, 'failure');
      return false;
    }
    if (normalizedUpdates.nationalId !== undefined) {
      const normalizedNationalId = toEnglishDigits(String(updates.nationalId)).trim();
      if (!isValidIranianNationalId(normalizedNationalId)) {
        logAuditEvent('پرونده بیماران', 'رد ویرایش کد ملی نامعتبر', 'کد ملی باید ۱۰ رقم معتبر باشد؛ مقدار واردشده ثبت نشد.', undefined, 'failure');
        return false;
      }
      let duplicateNationalId = false;
      try {
        if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientCreationMetadataSync) {
          const metadata = window.clinicStorage.getPatientCreationMetadataSync(normalizedNationalId, patientId);
          duplicateNationalId = metadata.duplicateNationalId;
        } else {
          duplicateNationalId = patients.some((patient) =>
            patient.id !== patientId &&
            toEnglishDigits(String(patient.nationalId || '')).trim() === normalizedNationalId
          );
        }
      } catch (error) {
        logAuditEvent('پرونده بیماران', 'رد ویرایش کد ملی', error instanceof Error ? error.message : 'بررسی تکراری بودن کد ملی ناموفق بود.', undefined, 'failure');
        return false;
      }

      if (duplicateNationalId) {
        logAuditEvent('پرونده بیماران', 'رد ویرایش کد ملی تکراری', 'کد ملی تکراری است؛ مقدار آن در گزارش ثبت نشد');
        return false;
      }
      normalizedUpdates.nationalId = normalizedNationalId;
    }

    setPatients((prev) =>
      prev.map((p) => (p.id === patientId ? { ...p, ...normalizedUpdates } : p))
    );
    if (activePatient && activePatient.id === patientId) {
      setActivePatient((prev) => (prev ? { ...prev, ...normalizedUpdates } : null));
    }
    logAuditEvent('پرونده بیماران', softDeleteOnly ? 'بایگانی پرونده بیمار' : 'ویرایش پرونده',
      softDeleteOnly ? 'پرونده از چرخه فعال خارج شد و سوابق آن حفظ شد.' : 'به‌روزرسانی اطلاعات بیمار',
      `شناسه ${patientId}`);
    return true;
  };

  // Prevent overlapping appointments for the same doctor, including during edits.
  const addAppointment = (aptData: Omit<Appointment, 'id' | 'createdAtJalali' | 'createdBy'>) => {
    if (!requirePermission('create_appointments', 'نوبت‌دهی', 'ثبت نوبت')) return { success: false, conflictMessage: 'مجوز ثبت نوبت برای این حساب فعال نیست.' };
    const candidate = {
      ...aptData,
      dateJalali: toEnglishDigits(String(aptData.dateJalali || '').trim()),
      time: toEnglishDigits(String(aptData.time || '').trim()),
    };
    const validationError = validateAppointmentSlot(candidate);
    if (candidate.status !== 'registered') {
      logAuditEvent('نوبت‌دهی', 'رد وضعیت اولیه نوبت نامعتبر', 'نوبت جدید باید ابتدا با وضعیت ثبت شده ایجاد شود؛ تغییر وضعیت از جدول انجام می‌شود.', undefined, 'failure');
      return { success: false, conflictMessage: 'نوبت جدید ابتدا با وضعیت «ثبت شده» ایجاد می‌شود؛ سپس وضعیت را از جدول نوبت‌ها تغییر دهید.' };
    }
    const doctor = staffList.find((member) => member.id === candidate.doctorId && member.role === 'doctor' && member.status === 'active');
    const patient = candidate.fileNumber === undefined ? undefined : getPatientByFileNumber(candidate.fileNumber);
    if (validationError || !doctor || !candidate.patientName.trim() ||
        (candidate.fileNumber !== undefined && (!Number.isSafeInteger(candidate.fileNumber) || !patient)) ||
        (candidate.amount !== undefined && (!Number.isSafeInteger(candidate.amount) || candidate.amount < 0))) {
      logAuditEvent('نوبت‌دهی', 'رد اطلاعات نوبت نامعتبر', validationError || 'بیمار، پزشک یا مبلغ نوبت معتبر نیست.', undefined, 'failure');
      return { success: false, conflictMessage: validationError || 'پرونده بیمار، پزشک یا مبلغ نوبت معتبر نیست.' };
    }
    if (!isCurrentWorkDayOpen && candidate.dateJalali === toEnglishDigits(getCurrentJalaliDate())) {
      logAuditEvent('نوبت‌دهی', 'رد ثبت نوبت امروز', 'روز کاری بسته است؛ ثبت نوبت برای امروز مجاز نیست.', undefined, 'failure');
      return { success: false, conflictMessage: 'روز کاری بسته شده است؛ برای ثبت نوبت امروز ابتدا مدیر باید روز را بازگشایی کند.' };
    }
    const normalizedAppointment = {
      ...candidate,
      doctorName: doctor.fullName,
      ...(patient ? { patientName: `${patient.firstName} ${patient.lastName}`, patientPhone: [patient.phone, patient.mobile].filter(Boolean).join(' -  ') } : {}),
    };
    const conflict = findAppointmentConflict(
      getAppointmentsForDoctorDate(normalizedAppointment.dateJalali, normalizedAppointment.doctorId),
      normalizedAppointment,
    );
    if (conflict) return { success: false, conflictMessage: `این زمان با نوبت ${conflict.time} بیمار ${conflict.patientName} تداخل دارد.` };
    if (isDuplicateSubmission(JSON.stringify(['appointment', candidate.fileNumber ?? null, candidate.patientName, candidate.doctorId, candidate.dateJalali, candidate.time, candidate.reason]))) {
      logAuditEvent('نوبت‌دهی', 'رد ثبت تکراری نوبت', 'درخواست یکسان در فاصله کوتاه دوباره ارسال شد.', undefined, 'failure');
      return { success: false, conflictMessage: 'این نوبت همین الان ثبت شده یا درخواست آن در حال انجام است.' };
    }

    const newApt: Appointment = {
      ...normalizedAppointment,
      ...(normalizedAppointment.followUp?.trim() ? { followUpBy: currentUser?.fullName || 'منشی' } : {}),
      id: createRecordId('apt'),
      createdBy: currentUser ? currentUser.fullName : 'منشی',
      createdAtJalali: getCurrentJalaliDate(),
    };
    setAppointments((prev) => [newApt, ...prev]);
    logAuditEvent('نوبت‌دهی', 'ثبت نوبت', 'نوبت جدید ثبت شد', `شناسه نوبت ${newApt.id}`);
    return { success: true, appointment: newApt };
  };

  const updateAppointment = (id: string, updates: Partial<Appointment>) => {
    if (!requirePermission('edit_appointments', 'نوبت‌دهی', 'ویرایش نوبت')) return { success: false, conflictMessage: 'مجوز ویرایش نوبت برای این حساب فعال نیست.' };
    const existingAppointment = getAppointmentById(id);
    if (!existingAppointment) return { success: false, conflictMessage: 'نوبت مورد نظر پیدا نشد.' };
    if (existingAppointment.status === 'cancelled') return { success: false, conflictMessage: 'نوبت لغوشده قابل ویرایش نیست.' };
    if (existingAppointment.status === 'done') return { success: false, conflictMessage: 'نوبت تکمیل‌شده قابل ویرایش نیست؛ سابقه درمان باید بدون تغییر باقی بماند.' };
    if (updates.status === 'cancelled') return { success: false, conflictMessage: 'برای لغو نوبت، ثبت دلیل لغو الزامی است؛ از عملیات لغو استفاده کنید.' };
    if (updates.status !== undefined && !canTransitionAppointmentStatus(existingAppointment.status, updates.status)) {
      return { success: false, conflictMessage: 'وضعیت نوبت قابل بازگشت یا تغییر از این مرحله نیست.' };
    }
    const editableFields: (keyof Appointment)[] = [
      'fileNumber', 'patientName', 'patientPhone', 'doctorId', 'doctorName', 'dateJalali',
      'time', 'durationMinutes', 'reason', 'amount', 'status', 'followUp',
    ];
    const safeUpdates = Object.fromEntries(
      editableFields.filter((field) => Object.prototype.hasOwnProperty.call(updates, field))
        .map((field) => [field, updates[field]])
    ) as Partial<Appointment>;
    if (!Object.keys(safeUpdates).length) return { success: false, conflictMessage: 'هیچ فیلد قابل ویرایشی برای ذخیره وجود ندارد.' };
    const updatedAppointment = { ...existingAppointment, ...safeUpdates };
    if (Object.prototype.hasOwnProperty.call(safeUpdates, 'followUp')) {
      updatedAppointment.followUpBy = updatedAppointment.followUp?.trim() ? currentUser?.fullName || 'کاربر' : undefined;
    }
    const normalizedAppointment = {
      ...updatedAppointment,
      dateJalali: toEnglishDigits(updatedAppointment.dateJalali),
      time: toEnglishDigits(updatedAppointment.time),
    };
    if (!isCurrentWorkDayOpen && normalizedAppointment.dateJalali === toEnglishDigits(getCurrentJalaliDate())) {
      logAuditEvent('نوبت‌دهی', 'رد ویرایش نوبت امروز', 'روز کاری بسته است؛ انتقال یا ویرایش نوبت برای امروز مجاز نیست.', `شناسه ${id}`, 'failure');
      return { success: false, conflictMessage: 'روز کاری بسته شده است؛ برای ثبت یا انتقال نوبت به امروز ابتدا مدیر باید روز را بازگشایی کند.' };
    }
    const validationError = validateAppointmentSlot(normalizedAppointment);
    const doctor = staffList.find((member) => member.id === normalizedAppointment.doctorId && member.role === 'doctor' && member.status === 'active');
    const patient = normalizedAppointment.fileNumber === undefined ? undefined : getPatientByFileNumber(normalizedAppointment.fileNumber);
    if (validationError || !doctor || !normalizedAppointment.patientName.trim() ||
        (normalizedAppointment.fileNumber !== undefined && (!Number.isSafeInteger(normalizedAppointment.fileNumber) || !patient)) ||
        (normalizedAppointment.amount !== undefined && (!Number.isSafeInteger(normalizedAppointment.amount) || normalizedAppointment.amount < 0)) ||
        !['done', 'visiting', 'registered', 'waiting', 'cancelled'].includes(normalizedAppointment.status)) {
      return { success: false, conflictMessage: validationError || 'پرونده بیمار، پزشک، وضعیت یا مبلغ نوبت معتبر نیست.' };
    }
    normalizedAppointment.doctorName = doctor.fullName;
    if (patient) {
      normalizedAppointment.patientName = `${patient.firstName} ${patient.lastName}`;
      normalizedAppointment.patientPhone = [patient.phone, patient.mobile].filter(Boolean).join(' -  ');
    }
    const scheduleChanged = 'doctorId' in safeUpdates || 'dateJalali' in safeUpdates || 'time' in safeUpdates || 'durationMinutes' in safeUpdates;
    if (scheduleChanged) {
      const conflict = findAppointmentConflict(
        getAppointmentsForDoctorDate(normalizedAppointment.dateJalali, normalizedAppointment.doctorId),
        normalizedAppointment,
        id,
      );
      if (conflict) return { success: false, conflictMessage: `این زمان با نوبت ${conflict.time} بیمار ${conflict.patientName} تداخل دارد.` };
    }
    setAppointments((prev) => prev.some(appointment => appointment.id === id)
      ? prev.map(appointment => appointment.id === id ? normalizedAppointment : appointment)
      : [normalizedAppointment, ...prev]);
    logAuditEvent('نوبت‌دهی', 'ویرایش نوبت', 'تغییر مشخصات نوبت', `شناسه ${id}`);
    return { success: true };
  };

  const cancelAppointment = (id: string, reason: string): boolean => {
    if (!requirePermission('cancel_appointments', 'نوبت‌دهی', 'لغو نوبت')) return false;
    const currentAppointment = getAppointmentById(id);
    const cancellation = prepareAppointmentCancellation(currentAppointment ? [currentAppointment] : [], id, reason);
    if (!cancellation.success) {
      const message = cancellation.code === 'invalid-reason'
        ? 'ثبت دلیل لغو نوبت الزامی است.'
        : 'نوبت پیدا نشد یا قبلاً لغو/تکمیل شده است.';
      logAuditEvent('نوبت‌دهی', 'رد لغو نوبت', message, `شناسه ${id}`, 'failure');
      return false;
    }
    if (!isCurrentWorkDayOpen && toEnglishDigits(cancellation.appointment.dateJalali) === toEnglishDigits(getCurrentJalaliDate())) {
      logAuditEvent('نوبت‌دهی', 'رد لغو نوبت روز بسته', 'روز کاری بسته است؛ لغو نوبت امروز مجاز نیست.', `شناسه ${id}`, 'failure');
      return false;
    }
    setAppointments((prev) => prev.some(item => item.id === id)
      ? prev.map(item => item.id === id ? cancellation.appointment : item)
      : [cancellation.appointment, ...prev]);
    logAuditEvent('نوبت‌دهی', 'لغو نوبت', 'نوبت لغو شد.', `شناسه ${id}`, 'success', cancellation.reason);
    return true;
  };

  const deleteAppointment = (id: string): boolean => {
    if (!requirePermission('delete_appointments', 'نوبت‌دهی', 'حذف نوبت از فهرست')) return false;
    const appointment = getAppointmentById(id);
    if (!appointment) {
      logAuditEvent('نوبت‌دهی', 'رد حذف نوبت', 'نوبت موردنظر پیدا نشد.', `شناسه ${id}`, 'failure');
      return false;
    }
    const deletedAppointment = { ...appointment, isDeleted: true };
    setAppointments((previous) => previous.some(item => item.id === id)
      ? previous.map(item => item.id === id ? deletedAppointment : item)
      : [deletedAppointment, ...previous]);
    logAuditEvent('نوبت‌دهی', 'حذف نوبت از فهرست', `نوبت ${appointment.patientName} در تاریخ ${appointment.dateJalali} از فهرست حذف شد؛ سابقه در پایگاه داده حفظ شد.`, `شناسه ${id}`);
    return true;
  };

  // Treatments
  const addTreatment = (tData: Omit<TreatmentRecord, 'id' | 'createdAtJalali' | 'createdBy'>): TreatmentRecord | null => {
    if (!requirePermission('create_treatments', 'ثبت درمان', 'ثبت درمان')) return null;
    if (currentUser?.role === 'receptionist' &&
        (tData.isInsuranceOnly === true || tData.isHiddenFromReception === true)) {
      logAuditEvent('ثبت درمان', 'رد ثبت وضعیت ویژه توسط منشی', 'حساب منشی اجازه ثبت درمان مخفی یا مطالبه صرفاً بیمه‌ای را ندارد.', `پرونده ${tData.fileNumber}`, 'failure');
      return null;
    }
    if (tData.isInsuranceOnly && (!hasPermission(currentUser, 'view_insurance_only_treatments') || !hasPermission(currentUser, 'create_insurance_only_treatments'))) {
      logAuditEvent('ثبت درمان', 'رد ثبت خدمت صرفاً بیمه‌ای فاقد مجوز', 'مجوز مستقل ثبت خدمت صرفاً بیمه‌ای برای این حساب فعال نیست.', `پرونده ${tData.fileNumber}`, 'failure');
      return null;
    }
    if (tData.isHiddenFromReception && (!hasPermission(currentUser, 'view_hidden_treatments') || !canManageHiddenTreatments(currentUser))) {
      logAuditEvent('ثبت درمان', 'رد ثبت خدمت مخفی فاقد مجوز', 'مجوز مستقل مدیریت درمان مخفی برای این حساب فعال نیست.', `پرونده ${tData.fileNumber}`, 'failure');
      return null;
    }
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('ثبت درمان', 'رد ثبت درمان', 'روز کاری بسته است؛ ثبت درمان جدید مجاز نیست.', undefined, 'failure');
      return null;
    }
    const patient = getPatientByFileNumber(tData.fileNumber);
    // A treatment-creation projection intentionally omits the patient's balance unless
    // the user has a balance permission. SQLite recalculates this ledger delta atomically.
    const hasVisiblePatientBalance = isVisiblePatientBalanceAvailable(patient?.balance);
    const canViewPatientLedgerBalance = hasPermission(currentUser, 'view_financial_balance') ||
      hasPermission(currentUser, 'view_patient_payment_balance');
    const performingDoctor = staffList.find((member) =>
      member.id === tData.doctorId && member.role === 'doctor' && member.status === 'active'
    );
    const assistant = tData.assistantId
      ? staffList.find((member) => member.id === tData.assistantId && member.role === 'assistant' && member.status === 'active')
      : undefined;
    const selectedInsurer = tData.insurerId
      ? insurers.find((item) => item.id === tData.insurerId && item.isActive)
      : undefined;
    const patientReferralLetters = patient?.referralLetters ?? [];
    const latestReferralLetter = patientReferralLetters[patientReferralLetters.length - 1];
    const referralLetterIsCurrent = !tData.insurerId && !tData.isFreeByZeroFranchise || Boolean(
      latestReferralLetter && latestReferralLetter.id === tData.referralLetterId &&
      (!tData.insurerId || latestReferralLetter.insurerId === tData.insurerId) &&
      Boolean(latestReferralLetter.number?.trim()) && isValidJalaliDate(latestReferralLetter.dateJalali)
    );
    const referralFranchiseMatches = !tData.insurerId && !tData.isFreeByZeroFranchise || Boolean(
      latestReferralLetter &&
      typeof latestReferralLetter.franchisePercent === 'number' &&
      Number.isFinite(latestReferralLetter.franchisePercent) &&
      (tData.isFreeByZeroFranchise
        ? tData.franchisePercent === 0
        : tData.franchisePercent === latestReferralLetter.franchisePercent)
    );
    const validationError = validateTreatmentAmounts(tData);
    const insuranceSettlement = tData.insurerId && Number.isFinite(tData.franchisePercent)
      ? calculateInsuranceSettlement(tData.grossAmount, tData.insuranceClaimBaseAmount || 0, tData.franchisePercent as number)
      : null;
    const cachedReferralInsuranceUsage = tData.insurerId && latestReferralLetter?.insuranceCapAmount != null
      ? getReferralInsuranceUsage(claims, getCachedTreatments(), latestReferralLetter, tData.fileNumber)
      : null;
    // Prefer the full SQLite-derived usage snapshot passed by the page. Main
    // independently verifies it against the complete database in the write transaction.
    const referralInsuranceUsed = tData.insurerId && latestReferralLetter?.insuranceCapAmount != null
      ? resolveReferralInsuranceUsage(tData.referralInsuranceUsedBefore, cachedReferralInsuranceUsage)
      : null;
    const referralCapAdjustment = tData.insurerId && latestReferralLetter?.insuranceCapAmount != null &&
        referralInsuranceUsed !== null && insuranceSettlement
      ? applyReferralInsuranceCap(
          tData.grossAmount,
          insuranceSettlement.insuranceShare,
          latestReferralLetter.insuranceCapAmount,
          referralInsuranceUsed,
        )
      : null;
    const hasReferralInsuranceCap = Boolean(tData.insurerId && latestReferralLetter?.insuranceCapAmount != null);
    const expectedInsuranceShare = referralCapAdjustment?.insuranceShare ?? insuranceSettlement?.insuranceShare;
    const expectedPatientShare = referralCapAdjustment?.patientShare ?? insuranceSettlement?.patientShare;
    const invalidReferralCapMetadata = hasReferralInsuranceCap
      ? !referralCapAdjustment ||
        tData.referralInsuranceCapAmount !== latestReferralLetter?.insuranceCapAmount ||
        tData.referralInsuranceUsedBefore !== referralCapAdjustment?.usedBefore ||
        tData.referralInsuranceRemainingBefore !== referralCapAdjustment?.remainingBefore ||
        tData.insuranceShareBeforeCap !== referralCapAdjustment?.insuranceShareBeforeCap ||
        tData.referralCapExcessToPatient !== referralCapAdjustment?.excessToPatient ||
        (referralCapAdjustment?.excessToPatient
          ? tData.referralCapOverrunConfirmed !== true || tData.isInsuranceOnly === true
          : tData.referralCapOverrunConfirmed === true)
      : tData.referralInsuranceCapAmount !== undefined ||
        tData.referralInsuranceUsedBefore !== undefined ||
        tData.referralInsuranceRemainingBefore !== undefined ||
        tData.insuranceShareBeforeCap !== undefined ||
        tData.referralCapExcessToPatient !== undefined ||
        tData.referralCapOverrunConfirmed !== undefined;
    const invalidInsuranceMetadata = Boolean(tData.insurerId) && (
      !insuranceSettlement ||
      !referralLetterIsCurrent ||
      !referralFranchiseMatches ||
      !tData.insuranceClaimServiceName?.trim() ||
      !tData.insuranceClaimServiceCode?.trim() ||
      tData.franchiseAmount !== insuranceSettlement?.franchiseAmount ||
      tData.insuranceShare !== expectedInsuranceShare ||
      tData.patientShare !== expectedPatientShare ||
      invalidReferralCapMetadata ||
      (tData.isInsuranceOnly && (tData.discount !== 0 || tData.netPayable !== 0))
    );
    const invalidFreeByZeroFranchise = Boolean(tData.isFreeByZeroFranchise) && (
      Boolean(tData.insurerId) ||
      !referralLetterIsCurrent ||
      !referralFranchiseMatches ||
      tData.franchisePercent !== 0 ||
      tData.franchiseAmount !== 0 ||
      tData.insuranceShare !== 0 ||
      (tData.insuranceClaimBaseAmount ?? 0) !== 0 ||
      Boolean(tData.insuranceClaimServiceName) ||
      Boolean(tData.isInsuranceOnly)
    );
    if (hasReferralInsuranceCap && (!referralCapAdjustment ||
        (referralCapAdjustment.excessToPatient > 0 &&
          (tData.referralCapOverrunConfirmed !== true || tData.isInsuranceOnly === true)))) {
      logAuditEvent('ثبت درمان', 'رد محاسبه سقف معرفی‌نامه',
        'اطلاعات مصرف قبلی، مانده سقف یا تأیید انتقال مازاد به سهم آزاد با محاسبه معتبر مطابقت ندارد.',
        'معرفی‌نامه ' + (latestReferralLetter?.number || ''), 'failure');
      return null;
    }
    if (!patient || !performingDoctor ||
        (tData.assistantId && !assistant) ||
        (tData.insurerId && (!selectedInsurer || !referralLetterIsCurrent)) || invalidInsuranceMetadata || invalidFreeByZeroFranchise ||
        (!validationError && !canSafelyApplyVisiblePatientBalanceDelta(patient.balance, tData.netPayable))) {
      logAuditEvent('ثبت درمان', 'رد ثبت درمان', 'پرونده، پزشک، دستیار، بیمه یا مانده حساب معتبر نیست.', undefined, 'failure');
      return null;
    }
    if (validationError) {
      logAuditEvent('ثبت درمان', 'رد مبلغ درمان نامعتبر', validationError, undefined, 'failure');
      return null;
    }
    const discountReason = typeof tData.discountReason === 'string' ? tData.discountReason.trim().slice(0, 500) : '';
    if (tData.discount > 0 && (!hasPermission(currentUser, 'manage_discounts') || !discountReason)) {
      logAuditEvent('ثبت درمان', 'رد تخفیف درمان فاقد مجوز یا دلیل',
        !hasPermission(currentUser, 'manage_discounts') ? 'مجوز اعطای تخفیف درمان فعال نیست.' : 'ثبت دلیل تخفیف درمان الزامی است.',
        'پرونده ' + tData.fileNumber, 'failure');
      return null;
    }
    if (tData.insuranceShare > 0 && !selectedInsurer) {
      logAuditEvent('ثبت درمان', 'رد سهم بیمه نامعتبر', 'برای سهم بیمه باید شرکت بیمه فعال انتخاب شود.', undefined, 'failure');
      return null;
    }
    const newTreatment: TreatmentRecord = {
      ...tData,
      discountReason: tData.discount > 0 ? discountReason : undefined,
      patientName: `${patient.firstName} ${patient.lastName}`,
      doctorName: performingDoctor.fullName,
      assistantName: assistant?.fullName,
      insuranceName: selectedInsurer?.name || 'آزاد',
      referralLetterId: selectedInsurer || tData.isFreeByZeroFranchise ? latestReferralLetter?.id : undefined,
      letterOfIntroNumber: selectedInsurer || tData.isFreeByZeroFranchise ? latestReferralLetter?.number : undefined,
      letterOfIntroDateJalali: selectedInsurer || tData.isFreeByZeroFranchise ? latestReferralLetter?.dateJalali : undefined,
      serviceRole: 'performed',
      id: createRecordId('t'),
      createdBy: currentUser ? currentUser.fullName : 'دندان‌پزشک',
      createdAtJalali: `${getCurrentJalaliDate()} - ${getCurrentTehranTime()}`,
    };
    const insuranceBillingTreatment: TreatmentRecord | null = selectedInsurer && tData.insuranceClaimBaseAmount ? {
      ...newTreatment,
      id: createRecordId('t'),
      serviceRole: 'insurance_claim',
      parentTreatmentId: newTreatment.id,
      serviceCode: tData.insuranceClaimServiceCode!.trim(),
      serviceName: tData.insuranceClaimServiceName!.trim(),
      grossAmount: 0,
      insuranceShare: 0,
      patientShare: 0,
      discount: 0,
      discountReason: undefined,
      isFullDiscount: false,
      netPayable: 0,
      insuranceClaimBaseAmount: tData.insuranceClaimBaseAmount,
      isInsuranceOnly: Boolean(tData.isInsuranceOnly),
      franchisePercent: undefined,
      franchiseAmount: undefined,
      referralInsuranceCapAmount: undefined,
      referralInsuranceUsedBefore: undefined,
      referralInsuranceRemainingBefore: undefined,
      insuranceShareBeforeCap: undefined,
      referralCapExcessToPatient: undefined,
      referralCapOverrunConfirmed: undefined,
      tariffVersion: tData.insuranceClaimTariffVersion || newTreatment.tariffVersion,
      performedTariffId: undefined,
    } : null;
    setTreatments((prev) => insuranceBillingTreatment
      ? [newTreatment, insuranceBillingTreatment, ...prev]
      : [newTreatment, ...prev]);
    queueActivityUpsert('treatments', newTreatment);
    if (insuranceBillingTreatment) queueActivityUpsert('treatments', insuranceBillingTreatment);

    // Main derives the authoritative patient-ledger delta from this treatment.
    // Never do arithmetic with a balance that IPC deliberately redacted.
    const treatmentDate = getCurrentJalaliDate();
    setPatients((prev) => prev.map((item) => item.id === patient.id ? {
      ...item,
      ...(canViewPatientLedgerBalance && hasVisiblePatientBalance
        ? { balance: (item.balance ?? 0) + tData.netPayable }
        : {}),
      lastVisitJalali: treatmentDate,
    } : item));
    setActivePatient((prev) => prev?.id === patient.id ? {
      ...prev,
      ...(canViewPatientLedgerBalance && hasVisiblePatientBalance
        ? { balance: (prev.balance ?? 0) + tData.netPayable }
        : {}),
      lastVisitJalali: treatmentDate,
    } : prev);

    // If insurance covered, add claim
    if (insuranceBillingTreatment && selectedInsurer) {
      const newClaim: InsuranceClaim = {
        id: createRecordId('clm'),
        fileNumber: patient.fileNumber,
        patientName: newTreatment.patientName,
        insurerId: selectedInsurer.id,
        insurerName: selectedInsurer.name,
        referralLetterId: newTreatment.referralLetterId,
        isInsuranceOnly: Boolean(tData.isInsuranceOnly),
        letterOfIntroNumber: newTreatment.letterOfIntroNumber,
        letterOfIntroDateJalali: newTreatment.letterOfIntroDateJalali,
        treatmentId: insuranceBillingTreatment.id,
        serviceName: insuranceBillingTreatment.serviceName,
        postOpPhotoReceived: false,
        submissionStatus: 'unsubmitted',
        grossTreatmentAmount: newTreatment.grossAmount,
        claimedAmount: tData.insuranceClaimBaseAmount!,
        expectedInsuranceAmount: tData.insuranceShare,
        acceptedAmount: 0,
        rejectedAmount: 0,
        status: 'submitted',
      };
      setClaims((prev) => [newClaim, ...prev]);
    }

    logAuditEvent('ثبت درمان', 'ثبت درمان دندانپزشکی', 'درمان برای پرونده ثبت شد', `شناسه درمان ${newTreatment.id}`);
    return redactTreatmentForPermission(currentUser, newTreatment);
  };

  const updateTreatment = (treatmentId: string, updates: Partial<Pick<TreatmentRecord,
    'doctorId' | 'assistantId' | 'serviceCode' | 'serviceName' | 'toothNumber' |
    'dateJalali' | 'time' | 'grossAmount' | 'discount' | 'discountReason' |
    'notes' | 'isHiddenFromReception' | 'isInsuranceOnly'>>): boolean => {
    const existing = findActivityRecord<TreatmentRecord>('treatments', treatmentId);
    if (!existing || existing.serviceRole === 'insurance_claim') return false;
    const patient = getPatientByFileNumber(existing.fileNumber);
    if (!patient) return false;

    const changed = Object.keys(updates).filter((key) =>
      JSON.stringify((existing as any)[key]) !== JSON.stringify((updates as any)[key]));
    if (!changed.length) return true;
    const generalTreatmentFields = new Set(['doctorId', 'assistantId', 'serviceCode', 'serviceName', 'toothNumber', 'dateJalali', 'time', 'notes']);
    if (changed.some(field => generalTreatmentFields.has(field)) &&
        !requirePermission('edit_treatments', 'ثبت درمان', 'ویرایش اطلاعات درمان')) return false;
    const financialFields = new Set(['grossAmount', 'discount', 'discountReason']);
    const financialChanged = changed.some((field) => financialFields.has(field));
    const insuranceBacked = Boolean(existing.insurerId || existing.isFreeByZeroFranchise ||
      existing.isInsuranceOnly || existing.insuranceClaimBaseAmount);
    if (financialChanged && insuranceBacked) {
      logAuditEvent('ثبت درمان', 'رد ویرایش مالی درمان بیمه‌ای', 'اصلاح مبالغ درمان بیمه‌ای تا زمان همگام‌سازی کامل اسناد مطالبه از این مسیر مسدود است.', treatmentId, 'failure');
      return false;
    }
    if (financialChanged && (!hasPermission(currentUser, 'edit_treatment_financials') ||
        !hasPermission(currentUser, 'view_financial_balance'))) return false;
    if (changed.includes('isHiddenFromReception') && (!hasPermission(currentUser, 'view_hidden_treatments') || !canManageHiddenTreatments(currentUser))) return false;
    if (changed.includes('isInsuranceOnly') && (!hasPermission(currentUser, 'view_insurance_only_treatments') || !hasPermission(currentUser, 'edit_insurance_only_treatments'))) return false;
    if (changed.includes('isInsuranceOnly') && (!existing.insurerId || !existing.referralLetterId || !existing.insuranceClaimServiceName?.trim() || !existing.insuranceClaimServiceCode?.trim() || existing.isFreeByZeroFranchise || existing.discount !== 0)) return false;
    if ((changed.includes('discount') || changed.includes('discountReason')) && existing.discount > 0 &&
        !hasPermission(currentUser, 'manage_discounts')) return false;

    const doctorWasChanged = updates.doctorId !== undefined && updates.doctorId !== existing.doctorId;
    const doctor = doctorWasChanged
      ? staffList.find((member) => member.id === updates.doctorId && member.role === 'doctor' && member.status === 'active')
      : undefined;
    if (doctorWasChanged && !doctor) return false;
    const assistantWasChanged = Object.prototype.hasOwnProperty.call(updates, 'assistantId') &&
      updates.assistantId !== existing.assistantId;
    const assistant = assistantWasChanged && updates.assistantId
      ? staffList.find((member) => member.id === updates.assistantId && member.role === 'assistant' && member.status === 'active')
      : undefined;
    if (assistantWasChanged && updates.assistantId && !assistant) return false;

    const canViewTreatmentFinancials = hasPermission(currentUser, 'view_financial_balance');
    const grossAmount = updates.grossAmount ?? existing.grossAmount;
    const discount = updates.discount ?? existing.discount;
    const patientShare = canViewTreatmentFinancials ? grossAmount - existing.insuranceShare : existing.patientShare;
    const next: TreatmentRecord = {
      ...existing,
      ...updates,
      doctorId: doctorWasChanged ? doctor!.id : existing.doctorId,
      doctorName: doctorWasChanged ? doctor!.fullName : existing.doctorName,
      assistantId: assistantWasChanged ? assistant?.id : existing.assistantId,
      assistantName: assistantWasChanged ? assistant?.fullName : existing.assistantName,
      ...(canViewTreatmentFinancials ? {
        grossAmount,
        patientShare,
        discount,
        netPayable: (updates.isInsuranceOnly ?? existing.isInsuranceOnly) || existing.isFreeByZeroFranchise ? 0 : patientShare - discount,
        isFullDiscount: patientShare > 0 && discount === patientShare,
        discountReason: discount > 0 ? (updates.discountReason ?? existing.discountReason ?? '').trim() : undefined,
      } : {}),
    };

    if (!next.serviceCode.trim() || !next.serviceName.trim() ||
        !isValidJalaliDate(next.dateJalali) ||
        !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(toEnglishDigits(next.time)) ||
        !isValidFdiToothNumber(next.toothNumber) ||
        (next.notes !== undefined && (typeof next.notes !== 'string' || next.notes.length > 1000)) ||
        (discount > 0 && !next.discountReason)) {
      logAuditEvent('ثبت درمان', 'رد ویرایش درمان نامعتبر', 'شرح خدمت، تاریخ، ساعت، دندان یا دلیل تخفیف معتبر نیست.', treatmentId, 'failure');
      return false;
    }
    if (financialChanged) {
      const validationError = validateTreatmentAmounts(next);
      if (validationError) {
        logAuditEvent('ثبت درمان', 'رد ویرایش مبلغ درمان نامعتبر', validationError, treatmentId, 'failure');
        return false;
      }
    }

    const balanceDelta = canViewTreatmentFinancials ? next.netPayable - existing.netPayable : 0;
    if (canViewTreatmentFinancials && !Number.isSafeInteger(patient.balance + balanceDelta)) return false;
    setTreatments((previous) => previous.map((treatment) => treatment.id === treatmentId ? next : treatment));
    queueActivityUpsert('treatments', next);
    if (canViewTreatmentFinancials && balanceDelta !== 0) {
      setPatients((previous) => previous.map((item) => item.id === patient.id
        ? { ...item, balance: item.balance + balanceDelta } : item));
      setActivePatient((previous) => previous?.id === patient.id
        ? { ...previous, balance: previous.balance + balanceDelta } : previous);
    }
    logAuditEvent('ثبت درمان', 'ویرایش درمان ثبت‌شده', 'اطلاعات مجاز درمان اصلاح شد؛ مبالغ در صورت تغییر با مانده بیمار تطبیق داده شدند.', treatmentId);
    return true;
  };

  const deleteTreatment = (treatmentId: string): boolean => {
    if (!requirePermission('delete_treatments', 'ثبت درمان', 'حذف درمان ثبت‌شده')) return false;
    const existing = findActivityRecord<TreatmentRecord>('treatments', treatmentId);
    const isInsuranceProtected = Boolean(existing && (
      existing.insurerId || (existing.insuranceName && existing.insuranceName !== 'آزاد') ||
      existing.isFreeByZeroFranchise || existing.isInsuranceOnly || existing.insuranceShare > 0 ||
      existing.insuranceClaimBaseAmount
    ));
    const isLinkedToClaim = claims.some((claim) => claim.treatmentId === treatmentId);
    if (!existing || existing.serviceRole === 'insurance_claim' || isLinkedToClaim ||
        (isInsuranceProtected && currentUser?.role !== 'manager')) {
      logAuditEvent('ثبت درمان', 'رد حذف درمان', 'حذف درمان بیمه‌ای فقط برای مدیر و پیش از اتصال به سند مطالبه مجاز است.', treatmentId, 'failure');
      return false;
    }
    const patient = getPatientByFileNumber(existing.fileNumber);
    if (!patient) return false;
    const canViewTreatmentFinancials = hasPermission(currentUser, 'view_financial_balance');
    if (canViewTreatmentFinancials && !Number.isSafeInteger(patient.balance - existing.netPayable)) return false;
    setTreatments((previous) => previous.filter((treatment) => treatment.id !== treatmentId));
    queueActivityDelete('treatments', treatmentId);
    if (canViewTreatmentFinancials) {
      setPatients((previous) => previous.map((item) => item.id === patient.id
        ? { ...item, balance: item.balance - existing.netPayable } : item));
      setActivePatient((previous) => previous?.id === patient.id
        ? { ...previous, balance: previous.balance - existing.netPayable } : previous);
    }
    logAuditEvent('ثبت درمان', 'حذف درمان ثبت‌شده', 'درمان آزاد حذف شد و اثر آن بر مانده پرونده اصلاح گردید.', treatmentId);
    return true;
  };
  // Payments (Section 4.7 & 14.7)
  const addPayment = (pData: Omit<PaymentRecord, 'id' | 'receiptNumber' | 'createdBy'>): PaymentRecord | null => {
    const linkedInstallment = pData.installmentPaymentKind === 'installment'
      ? installmentPlans.find(plan => plan.id === pData.installmentPlanId &&
          plan.fileNumber === pData.fileNumber && plan.status === 'active' &&
          plan.installments.some(item => item.id === pData.installmentId &&
            Number.isSafeInteger(item.amount) && Number.isSafeInteger(item.paidAmount) &&
            item.amount > item.paidAmount))
      : undefined;
    const isAuthorizedInstallmentReceipt = Boolean(
      linkedInstallment && canRecordInstallmentPayment(currentUser)
    );
    if (!isAuthorizedInstallmentReceipt &&
        !requirePermission('create_payments', 'پرداخت', 'ثبت دریافت وجه')) return null;
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('پرداخت', 'رد ثبت پرداخت', 'روز کاری بسته است؛ ثبت دریافت جدید مجاز نیست.', undefined, 'failure');
      return null;
    }
    const patient = getPatientByFileNumber(pData.fileNumber);
    if (!patient) {
      logAuditEvent('پرداخت', 'رد ثبت پرداخت', 'پرونده فعال بیمار برای این دریافت پیدا نشد.', undefined, 'failure');
      return null;
    }
    const validationError = validatePaymentAmounts(pData, patient.balance);
    const discountReason = typeof pData.discountReason === 'string' ? pData.discountReason.trim().slice(0, 500) : '';
    const canCreateZeroDiscountReceipt = pData.isFullDiscountZeroReceipt === true &&
      hasPermission(currentUser, 'create_zero_discount_receipts');
    const canApplyPaymentDiscount = hasPermission(currentUser, 'manage_discounts') || canCreateZeroDiscountReceipt;
    const configuredPaymentMethods = configurableOptions
      .filter((option) => option.categoryKey === 'paymentMethod' && option.isActive && !/نقد|cash/i.test(option.label))
      .map((option) => option.label);
    const invalidCardChannel = pData.cardAmount > 0 &&
      !matchesConfiguredPaymentMethod(pData.paymentMethod, configuredPaymentMethods);
    const missingCardTrackingNumber = pData.cardAmount > 0 && !pData.trackingNumber?.trim();
    if (validationError || missingCardTrackingNumber || !pData.paymentMethod.trim() || invalidCardChannel ||
        (pData.discount > 0 && (!canApplyPaymentDiscount || !discountReason))) {
      const reason = validationError ||
        (missingCardTrackingNumber
          ? 'برای پرداخت کارتخوان، شماره پیگیری الزامی است.'
          : invalidCardChannel
            ? 'برای دریافت غیرنقدی باید یکی از روش‌های پرداخت فعال و تعریف‌شده انتخاب شود.'
            : pData.discount > 0 && !canApplyPaymentDiscount
              ? 'مجوز اعطای تخفیف برای این حساب فعال نیست.'
              : pData.discount > 0 && !discountReason
                ? 'ثبت دلیل تخفیف الزامی است.'
                : 'روش پرداخت معتبر نیست.');
      logAuditEvent('پرداخت', 'رد ثبت پرداخت نامعتبر', reason, undefined, 'failure');
      return null;
    }
    const maxReceipt = isPackagedDesktopRuntime() && window.clinicStorage?.getMaximumReceiptNumberSync
      ? window.clinicStorage.getMaximumReceiptNumberSync()
      : payments.reduce((max, p) => (p.receiptNumber > max ? p.receiptNumber : max), 5000);
    const newReceipt = Math.max(lastReceiptNumber, maxReceipt) + 1;
    if (!Number.isSafeInteger(newReceipt)) {
      logAuditEvent('پرداخت', 'رد صدور رسید', 'شماره رسید از محدوده مجاز خارج شده است.', undefined, 'failure');
      return null;
    }
    if (isDuplicateSubmission(JSON.stringify(['payment', pData.fileNumber, pData.grossAmount, pData.discount, pData.netAmount, pData.cashAmount, pData.cardAmount, pData.paymentMethod, pData.trackingNumber || '', pData.dateJalali, pData.time, pData.notes || '']))) {
      logAuditEvent('پرداخت', 'رد ثبت تکراری دریافت', 'درخواست یکسان دریافت وجه در فاصله کوتاه دوباره ارسال شد.', `پرونده ${pData.fileNumber}`, 'failure');
      return null;
    }

    lastReceiptNumber = newReceipt;

    const employeeDiscountStaff = pData.discountCategory === 'employee'
      ? staffList.find((staff) => staff.id === pData.discountEmployeeId && staff.status === 'active' && staff.role !== 'doctor')
      : undefined;
    if (pData.discount > 0 && pData.discountCategory === 'employee' && !employeeDiscountStaff) {
      logAuditEvent('پرداخت', 'رد تخفیف کارکنان نامعتبر', 'برای تخفیف کارکنان، انتخاب کارمند فعال الزامی است.', `پرونده ${pData.fileNumber}`, 'failure');
      return null;
    }
    if (pData.discount > 0 && !['doctor', 'clinic', 'employee'].includes(pData.discountCategory || 'doctor')) {
      logAuditEvent('پرداخت', 'رد نوع تخفیف نامعتبر', 'نوع تخفیف معتبر نیست.', `پرونده ${pData.fileNumber}`, 'failure');
      return null;
    }
    const newPayment: PaymentRecord = {
      ...pData,
      discountDoctorId: pData.discountCategory === 'doctor' || !pData.discountCategory ? patient.primaryDoctorId : undefined,
      discountEmployeeName: employeeDiscountStaff?.fullName || pData.discountEmployeeName,
      discountDeductFromSalary: pData.discountCategory === 'employee' ? false : undefined,
      fileNumber: patient.fileNumber,
      patientName: `${patient.firstName} ${patient.lastName}`,
      discountReason: pData.discount > 0 ? discountReason : undefined,
      id: createRecordId('pay'),
      receiptNumber: newReceipt,
      createdBy: currentUser ? currentUser.fullName : 'صندوق‌دار',
    };

    setPayments((prev) => [newPayment, ...prev]);
    queueActivityUpsert('payments', newPayment);

    // Deduct the full receipted amount, including discounts, from the patient balance.
    const deductTotal = pData.isFullDiscountZeroReceipt
      ? (pData.discount || 0)
      : (pData.netAmount + (pData.discount || 0));
    const isInstallmentReceipt = /پرداخت قسط/.test(pData.notes || '');
    if (!isInstallmentReceipt) {
      setPatients((prev) => prev.map((item) => item.id === patient.id ? { ...item, balance: item.balance - deductTotal } : item));
      setActivePatient((prev) => prev?.id === patient.id ? { ...prev, balance: prev.balance - deductTotal } : prev);
    }

    logAuditEvent(
      'پرداخت',
      pData.isFullDiscountZeroReceipt ? 'ثبت خدمت با تخفیف کامل (رسید صفر)' : 'دریافت وجه',
      pData.isFullDiscountZeroReceipt
        ? 'ثبت رسید تخفیف کامل بدون دریافت وجه'
        : 'ثبت دریافت وجه؛ مبلغ و روش پرداخت در گزارش ممیزی ذخیره نمی‌شود',
      `رسید ${newReceipt}`
    );
    return newPayment;
  };

  const updatePayment = (paymentId: string, updates: Pick<PaymentRecord, 'grossAmount' | 'netAmount' | 'cashAmount' | 'cardAmount' | 'paymentMethod' | 'trackingNumber' | 'dateJalali' | 'time' | 'notes'>): boolean => {
    if (!hasPermission(currentUser, 'access_payments_page') ||
        !requirePermission('edit_payments', 'پرداخت', 'ویرایش رسید پرداخت')) return false;
    const existing = findActivityRecord<PaymentRecord>('payments', paymentId);
    if (!existing || existing.installmentPaymentKind || existing.installmentPlanId || existing.installmentId ||
        /پرداخت قسط|پیش‌پرداخت طرح اقساط/.test(existing.notes || '')) {
      logAuditEvent('پرداخت', 'رد ویرایش رسید', 'رسید مرتبط با اقساط یا رسید خارج از محدوده مجاز قابل ویرایش نیست.', paymentId, 'failure');
      return false;
    }
    const patient = getPatientByFileNumber(existing.fileNumber);
    if (!patient) return false;
    const updated: PaymentRecord = { ...existing, ...updates };
    const previousDeduction = existing.isFullDiscountZeroReceipt
      ? existing.discount : existing.netAmount + existing.discount;
    const nextDeduction = updated.isFullDiscountZeroReceipt
      ? updated.discount : updated.netAmount + updated.discount;
    const validationError = validatePaymentAmounts(updated, patient.balance + previousDeduction);
    const configuredPaymentMethods = configurableOptions
      .filter((option) => option.categoryKey === 'paymentMethod' && option.isActive && !/نقد|cash/i.test(option.label))
      .map((option) => option.label);
    const invalidCardChannel = updated.cardAmount > 0 &&
      !matchesConfiguredPaymentMethod(updated.paymentMethod, configuredPaymentMethods);
    const missingCardTrackingNumber = updated.cardAmount > 0 && !updated.trackingNumber?.trim();
    if (validationError || invalidCardChannel || missingCardTrackingNumber ||
        !Number.isSafeInteger(patient.balance + previousDeduction - nextDeduction)) {
      logAuditEvent('پرداخت', 'رد ویرایش رسید نامعتبر', validationError ||
        (invalidCardChannel ? 'روش غیرنقدی در فهرست روش‌های فعال تعریف نشده است.' :
          missingCardTrackingNumber ? 'برای پرداخت کارتخوان، شماره پیگیری الزامی است.' :
            'مانده جدید بیمار از محدوده عددی مجاز خارج است.'), paymentId, 'failure');
      return false;
    }

    setPayments((previous) => previous.map((payment) => payment.id === paymentId ? updated : payment));
    queueActivityUpsert('payments', updated);
    const balanceDelta = previousDeduction - nextDeduction;
    if (balanceDelta !== 0) {
      setPatients((previous) => previous.map((item) => item.id === patient.id
        ? { ...item, balance: item.balance + balanceDelta } : item));
      setActivePatient((previous) => previous?.id === patient.id
        ? { ...previous, balance: previous.balance + balanceDelta } : previous);
    }
    logAuditEvent('پرداخت', 'ویرایش رسید پرداخت', 'اطلاعات مجاز رسید اصلاح شد؛ جزئیات مبلغ در گزارش ممیزی امن ثبت می‌شود.', paymentId);
    return true;
  };

  const deletePayment = (paymentId: string): boolean => {
    if (!hasPermission(currentUser, 'access_payments_page') ||
        !requirePermission('delete_payments', 'پرداخت', 'حذف رسید پرداخت')) return false;
    const existing = findActivityRecord<PaymentRecord>('payments', paymentId);
    if (!existing) return false;
    const note = typeof existing.notes === 'string' ? existing.notes : '';
    const isDownpayment = existing.installmentPaymentKind === 'downpayment' || note.includes('پیش‌پرداخت طرح اقساط');
    const isInstallmentReceipt = existing.installmentPaymentKind === 'installment' &&
      note.includes('پرداخت قسط') && typeof existing.installmentPlanId === 'string' &&
      typeof existing.installmentId === 'string';
    const hasInstallmentLink = existing.installmentPaymentKind !== undefined ||
      existing.installmentPlanId !== undefined || existing.installmentId !== undefined || note.includes('پرداخت قسط');
    if (isDownpayment || (hasInstallmentLink && !isInstallmentReceipt)) {
      logAuditEvent('پرداخت', 'رد حذف رسید', 'حذف پیش‌پرداخت طرح یا رسید دارای پیوند نامعتبر از مسیر حذف رسید عادی مجاز نیست.', paymentId, 'failure');
      return false;
    }

    const patient = getPatientByFileNumber(existing.fileNumber);
    if (isInstallmentReceipt) {
      const amount = existing.netAmount;
      const plan = installmentPlans.find((item) => item.id === existing.installmentPlanId && item.fileNumber === existing.fileNumber);
      const installment = plan?.installments.find((item) => item.id === existing.installmentId);
      if (!patient || !plan || plan.status === 'voided' || !installment ||
          !Number.isSafeInteger(amount) || amount <= 0 || existing.discount !== 0 ||
          !Number.isSafeInteger(installment.paidAmount) || installment.paidAmount < amount ||
          !Number.isSafeInteger(patient.installmentBalance || 0) ||
          !Number.isSafeInteger((patient.installmentBalance || 0) + amount)) {
        logAuditEvent('پرداخت', 'رد حذف رسید قسط', 'رسید قسط به طرح و قسط معتبر متصل نیست یا برگشت مبلغ آن از محدوده مجاز خارج می‌شود.', paymentId, 'failure');
        return false;
      }
      const nextPaidAmount = installment.paidAmount - amount;
      const nextStatus: InstallmentItem['status'] = nextPaidAmount >= installment.amount ? 'paid' : nextPaidAmount > 0 ? 'partial' : 'unpaid';
      const nextInstallments = plan.installments.map((item) => {
        if (item.id !== installment.id) return item;
        const { paidDateJalali: _paidDate, ...withoutPaidDate } = item;
        return {
          ...withoutPaidDate,
          paidAmount: nextPaidAmount,
          status: nextStatus,
          ...(nextPaidAmount > 0 && installment.paidDateJalali ? { paidDateJalali: installment.paidDateJalali } : {}),
        };
      });
      const nextPlanStatus = nextInstallments.every((item) => item.paidAmount === item.amount) ? 'completed' : 'active';
      setPayments((previous) => previous.filter((payment) => payment.id !== paymentId));
      queueActivityDelete('payments', paymentId);
      setInstallmentPlans((previous) => previous.map((item) => item.id === plan.id
        ? { ...item, installments: nextInstallments, status: nextPlanStatus }
        : item));
      setPatients((previous) => previous.map((item) => item.id === patient.id
        ? { ...item, installmentBalance: (item.installmentBalance || 0) + amount } : item));
      setActivePatient((previous) => previous?.id === patient.id
        ? { ...previous, installmentBalance: (previous.installmentBalance || 0) + amount } : previous);
      logAuditEvent('پرداخت', 'حذف رسید قسط', 'رسید قسط حذف شد؛ مبلغ آن به مانده اقساط برگشت و وضعیت همان قسط و طرح بازبینی شد.', `رسید ${existing.receiptNumber}`);
      return true;
    }

    const restoredAmount = existing.isFullDiscountZeroReceipt
      ? existing.discount : existing.netAmount + existing.discount;
    if (!patient || !Number.isSafeInteger(restoredAmount) || restoredAmount <= 0 ||
        !Number.isSafeInteger(patient.balance + restoredAmount)) {
      logAuditEvent('پرداخت', 'رد حذف رسید نامعتبر', 'بازیابی مانده پرونده پس از حذف رسید از محدوده عددی مجاز خارج می‌شود.', paymentId, 'failure');
      return false;
    }
    setPayments((previous) => previous.filter((payment) => payment.id !== paymentId));
      queueActivityDelete('payments', paymentId);
    setPatients((previous) => previous.map((item) => item.id === patient.id
      ? { ...item, balance: item.balance + restoredAmount } : item));
    setActivePatient((previous) => previous?.id === patient.id
      ? { ...previous, balance: previous.balance + restoredAmount } : previous);
    logAuditEvent('پرداخت', 'حذف رسید پرداخت', 'رسید عادی حذف شد؛ سابقه ممیزی حفظ و مانده پرونده به میزان اثر مالی رسید اصلاح گردید.', `رسید ${existing.receiptNumber}`);
    return true;
  };

  // Installment Plans
  const addInstallmentPlan = (planData: Omit<InstallmentPlan, 'id' | 'planNumber' | 'createdAtJalali' | 'createdBy'>): InstallmentPlan | null => {
    if (!canExposeClinicData || !canManageInstallments(currentUser)) { logAuditEvent('اقساط', 'رد عملیات فاقد مجوز', 'مجوز مدیریت کامل اقساط وجود ندارد.', undefined, 'failure'); return null; }
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('اقساط', 'رد ایجاد طرح اقساط', 'روز کاری بسته است؛ ثبت طرح جدید مجاز نیست.', undefined, 'failure');
      return null;
    }
    const patient = getPatientByFileNumber(planData.fileNumber);
    const validationError = validateInstallmentPlanAmounts(planData);
    if (!patient || validationError) {
      logAuditEvent('اقساط', 'رد ایجاد طرح نامعتبر', validationError || 'پرونده فعال بیمار پیدا نشد.', undefined, 'failure');
      return null;
    }
    const maxPlan = installmentPlans.reduce((max, p) => (p.planNumber > max ? p.planNumber : max), 200);
    const newPlanNo = Math.max(lastInstallmentPlanNumber, maxPlan) + 1;
    if (!Number.isSafeInteger(newPlanNo)) {
      logAuditEvent('اقساط', 'رد شماره‌گذاری طرح', 'شماره طرح از محدوده مجاز خارج شده است.', undefined, 'failure');
      return null;
    }

    lastInstallmentPlanNumber = newPlanNo;
    const newPlan: InstallmentPlan = {
      ...planData,
      fileNumber: patient.fileNumber,
      patientName: `${patient.firstName} ${patient.lastName}`,
      id: createRecordId('plan'),
      planNumber: newPlanNo,
      status: 'active',
      createdBy: currentUser ? currentUser.fullName : 'حسابدار',
      createdAtJalali: getCurrentJalaliDate(),
    };

    setInstallmentPlans((prev) => [newPlan, ...prev]);
    logAuditEvent('اقساط', 'ایجاد برنامه اقساط', `برنامه با ${planData.installmentCount} قسط ایجاد شد`, `طرح ${newPlanNo}`);
    return newPlan;
  };

  const createInstallmentPlanWithDownpayment = (
    planData: Omit<InstallmentPlan, 'id' | 'planNumber' | 'createdAtJalali' | 'createdBy'>,
    downpaymentPayment: Omit<PaymentRecord, 'id' | 'receiptNumber' | 'createdBy'> | null
  ): { plan: InstallmentPlan; receipt: PaymentRecord | null } | null => {
    if (!canExposeClinicData || !canManageInstallments(currentUser)) { logAuditEvent('اقساط', 'رد عملیات فاقد مجوز', 'مجوز ایجاد طرح اقساط لازم است.', undefined, 'failure'); return null; }
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('اقساط', 'رد ایجاد طرح اقساط', 'روز کاری بسته است؛ ثبت طرح و پیش‌پرداخت مجاز نیست.', undefined, 'failure');
      return null;
    }
    const patient = getPatientByFileNumber(planData.fileNumber);
    const planError = validateInstallmentPlanAmounts(planData);
    // A valid advance payment may exceed today's patient debt; only the installment plan total caps its down payment.
    const downpaymentError = patient
      ? validateInstallmentDownpayment(downpaymentPayment, planData.downpayment, planData.fileNumber, planData.totalAmount)
      : null;
    const configuredPaymentMethods = configurableOptions
      .filter((option) => option.categoryKey === 'paymentMethod' && option.isActive && !/نقد|cash/i.test(option.label))
      .map((option) => option.label);
    const invalidDownpaymentChannel = Boolean(downpaymentPayment && downpaymentPayment.cardAmount > 0) &&
      !matchesConfiguredPaymentMethod(downpaymentPayment!.paymentMethod, configuredPaymentMethods);
    const missingDownpaymentTracking = Boolean(downpaymentPayment && downpaymentPayment.cardAmount > 0 && !downpaymentPayment.trackingNumber?.trim());
    if (!patient || planError || downpaymentError || invalidDownpaymentChannel || missingDownpaymentTracking ||
        planData.totalAmount > patient.balance ||
        (downpaymentPayment !== null && !Number.isSafeInteger(patient.balance - planData.downpayment))) {
      logAuditEvent('اقساط', 'رد ایجاد طرح نامعتبر', planError || downpaymentError || (planData.totalAmount > (patient?.balance ?? 0) ? 'مبلغ طرح اقساط از بدهی فعلی بیمار بیشتر است.' : missingDownpaymentTracking ? 'شماره پیگیری کارتخوان برای پیش‌پرداخت الزامی است.' : invalidDownpaymentChannel ? 'روش پرداخت غیرنقدی پیش‌پرداخت معتبر یا فعال نیست.' : 'پرونده فعال بیمار پیدا نشد یا مانده پس از پیش‌پرداخت از محدوده عددی مجاز خارج می‌شود.'), undefined, 'failure');
      return null;
    }
    const installmentFingerprint = planData.installments.map((item) => [item.installmentIndex, item.dueDateJalali, item.amount]);
    const downpaymentFingerprint = downpaymentPayment ? [downpaymentPayment.grossAmount, downpaymentPayment.paymentMethod, downpaymentPayment.cashAmount, downpaymentPayment.cardAmount, downpaymentPayment.trackingNumber || ''] : null;
    if (isDuplicateSubmission(JSON.stringify(['installment-plan', planData.fileNumber, planData.totalAmount, planData.downpayment, planData.installmentCount, planData.firstDueDateJalali, installmentFingerprint, downpaymentFingerprint]))) {
      logAuditEvent('اقساط', 'رد ثبت تکراری طرح', 'درخواست یکسان طرح اقساط در فاصله کوتاه دوباره ارسال شد.', `پرونده ${planData.fileNumber}`, 'failure');
      return null;
    }
    const planNo = Math.max(lastInstallmentPlanNumber, installmentPlans.reduce((max, item) => Math.max(max, item.planNumber), 200)) + 1;
    if (!Number.isSafeInteger(planNo)) return null;
    const planId = createRecordId('plan');
    lastInstallmentPlanNumber = planNo;
    let receipt: PaymentRecord | null = null;
    if (downpaymentPayment) {
      const maxReceipt = isPackagedDesktopRuntime() && window.clinicStorage?.getMaximumReceiptNumberSync
      ? window.clinicStorage.getMaximumReceiptNumberSync()
      : payments.reduce((max, item) => Math.max(max, item.receiptNumber), 5000);
    const receiptNo = Math.max(lastReceiptNumber, maxReceipt) + 1;
      if (!Number.isSafeInteger(receiptNo)) return null;
      lastReceiptNumber = receiptNo;
      receipt = {
        ...downpaymentPayment,
        fileNumber: patient.fileNumber,
        patientName: `${patient.firstName} ${patient.lastName}`,
        id: createRecordId('pay'),
        receiptNumber: receiptNo,
        installmentPlanId: planId,
        installmentPaymentKind: 'downpayment',
        notes: 'پیش‌پرداخت طرح اقساط',
        createdBy: currentUser ? currentUser.fullName : 'صندوق‌دار',
      };
      setPayments((previous) => [receipt!, ...previous]);
      queueActivityUpsert('payments', receipt!);
    }
    const plan: InstallmentPlan = {
      ...planData,
      fileNumber: patient.fileNumber,
      patientName: `${patient.firstName} ${patient.lastName}`,
      id: planId,
      planNumber: planNo,
      status: 'active',
      balanceTransferred: true,
      createdBy: currentUser ? currentUser.fullName : 'حسابدار',
      createdAtJalali: getCurrentJalaliDate(),
    };
    setInstallmentPlans((prev) => [plan, ...prev]);
    setPatients((prev) => prev.map((item) => item.id === patient.id
      ? { ...item, balance: item.balance - planData.totalAmount, installmentBalance: (item.installmentBalance || 0) + planData.totalAmount - planData.downpayment }
      : item));
    setActivePatient((prev) => prev?.id === patient.id
      ? { ...prev, balance: prev.balance - planData.totalAmount, installmentBalance: (prev.installmentBalance || 0) + planData.totalAmount - planData.downpayment }
      : prev);
    logAuditEvent('اقساط', 'ایجاد طرح اقساط', 'کل مبلغ طرح از بدهی جاری کسر و به مانده اقساط منتقل شد.', `طرح ${planNo}`);
    return { plan, receipt };
  };

  const setEmployeeDiscountDeduction = (paymentId: string, deductFromSalary: boolean): boolean => {
    if (!canExposeClinicData || !(currentUser?.role === 'manager' || hasPermission(currentUser, 'approve_payroll'))) {
      logAuditEvent('حقوق و دستمزد', 'رد تغییر تصمیم تخفیف کارکنان', 'مجوز تصمیم‌گیری درباره کسر تخفیف از حقوق وجود ندارد.', `رسید ${paymentId}`, 'failure');
      return false;
    }
    const payment = findActivityRecord<PaymentRecord>('payments', paymentId);
    if (payment?.discountCategory !== 'employee') return false;
    if (!payment || typeof deductFromSalary !== 'boolean') return false;
    const updatedPayment = { ...payment, discountDeductFromSalary: deductFromSalary };
    setPayments((previous) => previous.map((item) => item.id === paymentId ? updatedPayment : item));
    queueActivityUpsert('payments', updatedPayment);
    logAuditEvent('حقوق و دستمزد', 'تصمیم درباره کسر تخفیف کارمند', deductFromSalary ? 'تخفیف از حقوق کارمند کسر می‌شود.' : 'تخفیف صرفاً اطلاعاتی است و از حقوق کسر نمی‌شود.', `رسید ${payment.receiptNumber}`);
    return true;
  };

  const payInstallment = (planId: string, installmentId: string, amount: number, method: 'cash' | 'card' = 'cash', paymentChannel?: string, trackingNumber?: string, onReceipt?: (receipt: PaymentRecord) => void): boolean => {
    if (!canExposeClinicData || !canRecordInstallmentPayment(currentUser)) { logAuditEvent('اقساط', 'رد عملیات فاقد مجوز', 'مجوز مستقل پرداخت قسط وجود ندارد.', `طرح ${planId}`, 'failure'); return false; }
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('اقساط', 'رد پرداخت قسط', 'روز کاری بسته است؛ دریافت وجه مجاز نیست.', `طرح ${planId}`, 'failure');
      return false;
    }
    const plan = installmentPlans.find((item) => item.id === planId);
    if (plan && !canViewAllInstallments(currentUser) && (!activePatient || activePatient.fileNumber !== plan.fileNumber)) {
      logAuditEvent('اقساط', 'رد پرداخت قسط خارج از پرونده فعال', 'برای پرداخت این قسط باید ابتدا پرونده همان بیمار باز شود.', `طرح ${planId}`, 'failure');
      return false;
    }
    const installment = plan?.installments.find((item) => item.id === installmentId);
    const remaining = installment ? installment.amount - installment.paidAmount : 0;
    const configuredPaymentMethods = configurableOptions
      .filter((option) => option.categoryKey === 'paymentMethod' && option.isActive && !/نقد|cash/i.test(option.label))
      .map((option) => option.label);
    const validCardChannel = method === 'card' &&
      typeof paymentChannel === 'string' &&
      configuredPaymentMethods.includes(paymentChannel.trim());
    const validCardTracking = method === 'card' && typeof trackingNumber === 'string' && trackingNumber.trim().length > 0;

    if (!plan || !installment || !['cash', 'card'].includes(method) || !Number.isSafeInteger(amount) || amount <= 0 || amount > remaining ||
        (method === 'card' && (!validCardChannel || !validCardTracking))) {
      logAuditEvent('اقساط', 'رد پرداخت قسط', 'مبلغ پرداختی نامعتبر یا بیشتر از مانده قسط بود', `طرح ${planId} / قسط ${installmentId}`, 'failure');
      return false;
    }

    if (plan.status !== 'active' || !Number.isSafeInteger(installment.paidAmount) || installment.paidAmount < 0) {
      logAuditEvent('اقساط', 'رد پرداخت قسط', 'وضعیت طرح یا مانده قسط معتبر نیست.', `طرح ${planId}`, 'failure');
      return false;
    }
    const newPaid = installment.paidAmount + amount;
    if (!Number.isSafeInteger(newPaid)) return false;
    if (isDuplicateSubmission(JSON.stringify(['installment-payment', planId, installmentId, amount, method, paymentChannel || '', trackingNumber || '']))) {
      logAuditEvent('اقساط', 'رد پرداخت تکراری قسط', 'درخواست یکسان پرداخت قسط در فاصله کوتاه دوباره ارسال شد.', `طرح ${planId} / قسط ${installmentId}`, 'failure');
      return false;
    }

    // Record the financial receipt first; never mark an installment paid if the ledger rejects it.
    const receipt = addPayment({
      fileNumber: plan.fileNumber,
      patientName: plan.patientName,
      grossAmount: amount,
      discount: 0,
      isFullDiscountZeroReceipt: false,
      netAmount: amount,
      cashAmount: method === 'cash' ? amount : 0,
      cardAmount: method === 'card' ? amount : 0,
      paymentMethod: method === 'cash' ? 'نقدی - پرداخت قسط' : `${paymentChannel!.trim()} - پرداخت قسط`,
      trackingNumber: method === 'card' ? trackingNumber!.trim() : '',
      dateJalali: getCurrentJalaliDate(),
      time: getCurrentTehranTime(),
      notes: `پرداخت قسط ${installment.installmentIndex} از طرح شماره ${plan.planNumber}`,
      installmentPlanId: plan.id,
      installmentId: installment.id,
      installmentPaymentKind: 'installment',
    });
    if (!receipt) return false;

    setInstallmentPlans((prev) =>
      prev.map((currentPlan) => {
        if (currentPlan.id !== planId) return currentPlan;
        const updatedInsts = currentPlan.installments.map((inst) => {
          if (inst.id !== installmentId) return inst;
          return {
            ...inst,
            paidAmount: newPaid,
            status: (newPaid >= inst.amount ? 'paid' : 'partial') as 'paid' | 'partial',
            paidDateJalali: getCurrentJalaliDate(),
          };
        });
        const allPaid = updatedInsts.every((item) => item.status === 'paid');
        return {
          ...currentPlan,
          installments: updatedInsts,
          status: allPaid ? 'completed' : 'active',
        };
      })
    );
    setPatients((prev) => prev.map((item) => item.fileNumber === plan.fileNumber
      ? { ...item, installmentBalance: Math.max(0, (item.installmentBalance || 0) - amount) }
      : item));
    setActivePatient((prev) => prev?.fileNumber === plan.fileNumber
      ? { ...prev, installmentBalance: Math.max(0, (prev.installmentBalance || 0) - amount) }
      : prev);
    logAuditEvent('اقساط', 'پرداخت قسط', 'پرداخت قسط ثبت شد', `طرح ${planId} / قسط ${installmentId}`);
    onReceipt?.(receipt);
    return true;
  };

  const voidInstallmentPlan = (planId: string): boolean => {
    const canVoidInstallments = currentUser?.role === 'manager' ||
      hasPermission(currentUser, 'manage_installments') ||
      (hasPermission(currentUser, 'void_installment_plans') && canViewAllInstallments(currentUser));
    if (!canExposeClinicData || !canVoidInstallments) {
      logAuditEvent('اقساط', 'رد لغو طرح اقساط', 'برای مشاهده سوابق کامل و لغو طرح، مجوزهای مستقل لازم است.', `طرح ${planId}`, 'failure');
      return false;
    }
    const plan = installmentPlans.find((item) => item.id === planId);
    if (!plan || plan.status !== 'active') {
      logAuditEvent('اقساط', 'رد لغو طرح اقساط', 'طرح پیدا نشد یا قبلاً بسته شده است.', `طرح ${planId}`, 'failure');
      return false;
    }
    const patient = getPatientByFileNumber(plan.fileNumber);
    const installmentsAreValid = plan.installments.every((item) =>
      Number.isSafeInteger(item.amount) && item.amount >= 0 &&
      Number.isSafeInteger(item.paidAmount) && item.paidAmount >= 0 && item.paidAmount <= item.amount
    );
    const outstanding = plan.installments.reduce((sum, item) => sum + Math.max(0, item.amount - item.paidAmount), 0);
    const shouldReverseTransferredBalance = plan.balanceTransferred === true;
    const currentInstallmentBalance = patient?.installmentBalance ?? 0;
    if (!patient || !installmentsAreValid || !Number.isSafeInteger(outstanding) || outstanding <= 0 ||
        (shouldReverseTransferredBalance && (
          !Number.isSafeInteger(patient.balance + outstanding) ||
          !Number.isSafeInteger(currentInstallmentBalance) ||
          currentInstallmentBalance < outstanding
        ))) {
      logAuditEvent('اقساط', 'رد لغو طرح اقساط', 'مانده طرح یا پرونده بیمار برای لغو معتبر نیست.', `طرح ${planId}`, 'failure');
      return false;
    }
    setInstallmentPlans((previous) => previous.map((item) => item.id === planId ? { ...item, status: 'voided' } : item));
    if (shouldReverseTransferredBalance) {
      setPatients((previous) => previous.map((item) => item.id === patient.id
        ? { ...item, balance: item.balance + outstanding, installmentBalance: Math.max(0, (item.installmentBalance || 0) - outstanding) }
        : item));
      setActivePatient((previous) => previous?.id === patient.id
        ? { ...previous, balance: previous.balance + outstanding, installmentBalance: Math.max(0, (previous.installmentBalance || 0) - outstanding) }
        : previous);
    }
    logAuditEvent('اقساط', 'لغو طرح اقساط', shouldReverseTransferredBalance
      ? `مانده پرداخت‌نشده به بدهی جاری بیمار برگشت داده شد؛ پرداخت‌های قبلی حفظ شدند. مبلغ برگشتی: ${outstanding}`
      : 'طرح قدیمی لغو شد؛ چون مانده آن قبلاً از بدهی به مانده اقساط منتقل نشده بود، مانده حساب تغییر نکرد.',
      `طرح ${plan.planNumber}`);
    return true;
  };

  // Insurance
  const addInsuranceCompany = (insData: Omit<InsuranceCompany, 'id'>): boolean => {
    if (!requirePermission('create_insurance', 'شرکت بیمه', 'افزودن شرکت بیمه')) return false;
    const name = typeof insData.name === 'string' ? insData.name.trim() : '';
    const contractNumber = typeof insData.contractNumber === 'string' ? insData.contractNumber.trim() : '';
    const validity = toEnglishDigits(String(insData.validityJalali || '')).trim();
    const [year, month, day] = validity.split('/').map(Number);
    const capAmount = insData.capAmount === undefined || insData.capAmount === null ? null : insData.capAmount;
    try { jalaliToGregorian(year, month, day); } catch {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت بیمه‌گر نامعتبر', 'تاریخ اعتبار شرکت بیمه معتبر نیست.', undefined, 'failure');
      return false;
    }
    if (!name || !contractNumber || typeof insData.isActive !== 'boolean' ||
        (capAmount !== null && (!Number.isSafeInteger(capAmount) || capAmount < 0)) ||
        insurers.some((item) => item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت بیمه‌گر نامعتبر', 'نام تکراری، شماره قرارداد یا سقف تعهد نامعتبر است.', undefined, 'failure');
      return false;
    }
    const newIns: InsuranceCompany = {
      ...insData, name, contractNumber, validityJalali: validity, capAmount,
      id: createRecordId('ins'),
    };
    setInsurers((prev) => [...prev, newIns]);
    logAuditEvent('بیمه و تعرفه', 'افزودن شرکت بیمه', newIns.name);
    return true;
  };

  const updateInsuranceCompany = (id: string, updates: Partial<InsuranceCompany>): boolean => {
    const existing = insurers.find((item) => item.id === id);
    if (!existing) return false;
    const statusOnlyUpdate = Object.keys(updates).length === 1 && Object.prototype.hasOwnProperty.call(updates, 'isActive');
    if (statusOnlyUpdate) {
      const permission = updates.isActive === true ? 'approve_insurance' : 'delete_insurance';
      if (!requirePermission(permission, 'شرکت بیمه', updates.isActive ? 'فعال‌سازی شرکت بیمه' : 'غیرفعال‌سازی شرکت بیمه')) return false;
    } else if (!requirePermission('edit_insurance', 'شرکت بیمه', 'ویرایش شرکت بیمه')) {
      return false;
    }
    const name = typeof updates.name === 'string' ? updates.name.trim() : existing.name;
    const contractNumber = typeof updates.contractNumber === 'string' ? updates.contractNumber.trim() : existing.contractNumber;
    const validity = toEnglishDigits(String(updates.validityJalali ?? existing.validityJalali)).trim();
    const capAmount = Object.prototype.hasOwnProperty.call(updates, 'capAmount') ? updates.capAmount : existing.capAmount;
    const [year, month, day] = validity.split('/').map(Number);
    try { jalaliToGregorian(year, month, day); } catch {
      logAuditEvent('بیمه و تعرفه', 'رد ویرایش بیمه‌گر نامعتبر', 'تاریخ اعتبار شرکت بیمه معتبر نیست.', id, 'failure');
      return false;
    }
    if (!name || !contractNumber ||
        (capAmount !== undefined && capAmount !== null && (!Number.isSafeInteger(capAmount) || capAmount < 0)) ||
        insurers.some((item) => item.id !== id && item.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
      logAuditEvent('بیمه و تعرفه', 'رد ویرایش بیمه‌گر نامعتبر', 'نام تکراری، شماره قرارداد یا سقف تعهد نامعتبر است.', id, 'failure');
      return false;
    }
    const safeUpdates: Partial<InsuranceCompany> = {
      name, contractNumber, validityJalali: validity, capAmount: capAmount ?? null,
    };
    if (updates.isActive !== undefined) {
      if (typeof updates.isActive !== 'boolean') return false;
      safeUpdates.isActive = updates.isActive;
    }
    if (updates.notes !== undefined) safeUpdates.notes = typeof updates.notes === 'string' ? updates.notes.trim().slice(0, 1000) : undefined;
    setInsurers((prev) => prev.map((item) => item.id === id ? { ...item, ...safeUpdates } : item));
    logAuditEvent('بیمه و تعرفه', 'ویرایش شرکت بیمه', `شناسه ${id}`);
    return true;
  };

  const addTariff = (tData: Omit<TariffItem, 'id'>): boolean => {
    if (!requireAnyPermission(['create_tariffs', 'manage_tariffs'], 'تعرفه‌ها', 'ثبت تعرفه')) return false;
    const resolvedTariffType = tData.tariffType ?? (tData.insuranceId ? 'insurance' as const : 'free' as const);
    const normalized = {
      ...tData,
      tariffType: resolvedTariffType,
      insuranceId: resolvedTariffType === 'free' ? undefined : (typeof tData.insuranceId === 'string' ? tData.insuranceId.trim() : ''),
      serviceCode: typeof tData.serviceCode === 'string' ? tData.serviceCode.trim() : '',
      serviceName: typeof tData.serviceName === 'string' ? tData.serviceName.trim() : '',
      version: typeof tData.version === 'string' ? tData.version.trim() : '',
      validFromJalali: toEnglishDigits(String(tData.validFromJalali || '')).trim(),
    };
    const validationError = validateTariffAmounts(normalized);
    const validEffectiveDate = isValidJalaliDate(normalized.validFromJalali);
    const insurerExists = normalized.tariffType === 'free'
      ? !normalized.insuranceId
      : insurers.some((item) => item.id === normalized.insuranceId && item.isActive);
    const duplicate = tariffs.some((item) =>
      (item.insuranceId ?? '') === (normalized.insuranceId ?? '') &&
      (item.tariffType ?? (item.insuranceId ? 'insurance' : 'free')) === normalized.tariffType &&
      item.serviceCode.toLowerCase() === normalized.serviceCode.toLowerCase() &&
      item.version.toLowerCase() === normalized.version.toLowerCase()
    );
    if (!insurerExists || !normalized.serviceCode || !normalized.serviceName || !normalized.version || !validEffectiveDate || validationError || duplicate) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت تعرفه نامعتبر', validationError || (!validEffectiveDate ? 'تاریخ شروع اعتبار تعرفه معتبر نیست.' : 'نوع تعرفه، بیمه‌گر موردنیاز، کد خدمت و نسخه یکتا را بررسی کنید.'), normalized.serviceName || undefined, 'failure');
      return false;
    }
    const duplicateSubmissionKey = JSON.stringify([
      'tariff', normalized.tariffType, normalized.insuranceId, normalized.serviceCode.toLowerCase(),
      normalized.version.toLowerCase(), normalized.serviceName,
      normalized.freePrice, normalized.contractPrice, normalized.insuranceShare, normalized.patientShare,
    ]);
    if (isDuplicateSubmission(duplicateSubmissionKey)) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت تکراری تعرفه', 'درخواست یکسان برای ثبت تعرفه در فاصله کوتاه دوباره ارسال شد.', normalized.serviceName, 'failure');
      return false;
    }
    const randomId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0')
    ).join('');
    const newTariff: TariffItem = { ...normalized, isActive: normalized.isActive ?? true, id: `tar_${randomId}` };
    setTariffs((prev) => [...prev, newTariff]);
    logAuditEvent('بیمه و تعرفه', 'ثبت تعرفه جدید', `${normalized.serviceName} (${normalized.version})`);
    return true;
  };

  const updateTariff = (id: string, updates: Partial<TariffItem>): boolean => {
    const target = tariffs.find((item) => item.id === id);
    if (!target) return false;
    const statusOnlyUpdate = Object.keys(updates).length === 1 && Object.prototype.hasOwnProperty.call(updates, 'isActive');
    if (statusOnlyUpdate) {
      const permission = updates.isActive === true ? 'approve_insurance_services' : 'delete_insurance_services';
      if (!requireAnyPermission([updates.isActive === true ? 'approve_tariffs' : 'delete_tariffs', 'manage_tariffs'], 'تعرفه‌ها', updates.isActive ? 'فعال‌سازی نسخه تعرفه' : 'غیرفعال‌سازی نسخه تعرفه')) return false;
    } else if (!requireAnyPermission(['edit_tariffs', 'manage_tariffs'], 'تعرفه‌ها', 'ویرایش نسخه تعرفه')) {
      return false;
    }
    const resolvedTariffType = updates.tariffType ?? target.tariffType ?? (target.insuranceId ? 'insurance' : 'free');
    const updated = {
      ...target,
      ...updates,
      serviceCode: typeof updates.serviceCode === 'string' ? updates.serviceCode.trim() : target.serviceCode,
      serviceName: typeof updates.serviceName === 'string' ? updates.serviceName.trim() : target.serviceName,
      version: typeof updates.version === 'string' ? updates.version.trim() : target.version,
      validFromJalali: typeof updates.validFromJalali === 'string'
        ? updates.validFromJalali.trim()
        : target.validFromJalali,
      tariffType: resolvedTariffType,
      insuranceId: resolvedTariffType === 'free' ? undefined : (typeof updates.insuranceId === 'string' ? updates.insuranceId.trim() : target.insuranceId),
      id,
    };
    const targetTariffType = target.tariffType ?? (target.insuranceId ? 'insurance' : 'free');
    const usedByTreatment = isPackagedDesktopRuntime() && window.clinicStorage?.hasTreatmentUsingTariffSync
      ? window.clinicStorage.hasTreatmentUsingTariffSync({
          ...target,
          insuranceName: insurers.find((item) => item.id === target.insuranceId)?.name,
        })
      : treatments.some((treatment) =>
          treatment.serviceRole !== 'insurance_claim' && (
            treatment.performedTariffId === id || (!treatment.performedTariffId && (
              targetTariffType === 'free'
                ? treatment.serviceCode === target.serviceCode && treatment.tariffVersion === target.version && !treatment.insurerId
                : treatment.serviceCode === target.serviceCode && treatment.tariffVersion === target.version &&
                  (treatment.insurerId === target.insuranceId || (!treatment.insurerId && treatment.insuranceName === insurers.find((item) => item.id === target.insuranceId)?.name))
            ))
          )
        );
    const protectedFields: (keyof TariffItem)[] = [
      'insuranceId', 'tariffType', 'serviceCode', 'serviceName', 'freePrice', 'contractPrice',
      'insuranceShare', 'patientShare', 'version', 'validFromJalali',
    ];
    const changesHistoricalData = protectedFields.some((field) => updated[field] !== target[field]);
    const validationError = validateTariffAmounts(updated);
    const validEffectiveDate = isValidJalaliDate(updated.validFromJalali);
    const insurerExists = updated.tariffType === 'free'
      ? !updated.insuranceId
      : insurers.some((item) => item.id === updated.insuranceId);
    const duplicate = tariffs.some((item) =>
      item.id !== id &&
      (item.insuranceId ?? '') === (updated.insuranceId ?? '') &&
      (item.tariffType ?? (item.insuranceId ? 'insurance' : 'free')) === updated.tariffType &&
      item.serviceCode.toLowerCase() === updated.serviceCode.toLowerCase() &&
      item.version.toLowerCase() === updated.version.toLowerCase()
    );
    if ((usedByTreatment && changesHistoricalData) || !insurerExists || !updated.serviceCode || !updated.serviceName ||
        !updated.version || !validEffectiveDate || validationError || duplicate) {
      const reason = usedByTreatment && changesHistoricalData
        ? 'این نسخه در درمان ثبت‌شده استفاده شده است؛ برای تغییر مبلغ یا مشخصات، نسخه جدید بسازید.'
        : validationError || (!validEffectiveDate ? 'تاریخ شروع اعتبار تعرفه معتبر نیست.' : 'نوع تعرفه، بیمه‌گر، مشخصات یا یکتایی نسخه معتبر نیست.');
      logAuditEvent('بیمه و تعرفه', 'رد ویرایش تعرفه نامعتبر', reason, id, 'failure');
      return false;
    }
    setTariffs((prev) => prev.map((item) => item.id === id ? updated : item));
    logAuditEvent('بیمه و تعرفه', 'ویرایش نسخه تعرفه', `${target.serviceName} / ${target.version}`, id);
    return true;
  };

  const deactivateTariff = (id: string): boolean => {
    if (!requireAnyPermission(['delete_tariffs', 'manage_tariffs'], 'تعرفه‌ها', 'غیرفعال‌سازی نسخه تعرفه')) return false;
    const target = tariffs.find((item) => item.id === id);
    if (!target) return false;
    setTariffs((prev) => prev.map((item) => item.id === id ? { ...item, isActive: false } : item));
    logAuditEvent('بیمه و تعرفه', 'غیرفعال‌سازی نسخه تعرفه', `نسخه از فهرست ثبت درمان حذف شد و سوابق قبلی حفظ شد: ${target.serviceName} / ${target.version}`, id);
    return true;
  };

  const updateClaimAmounts = (claimId: string, acceptedAmount: number, rejectedAmount: number): boolean => {
    if (!requireInsuranceActionPermission('approve_insurance', 'بیمه و تعرفه', 'تأیید یا رد مبالغ مطالبه بیمه')) return false;
    const claim = claims.find((item) => item.id === claimId);
    const alreadyReceived = getInsuranceReceiptTotalByClaim(claimId);
    const insurerPayableLimit = claim?.expectedInsuranceAmount ?? claim?.claimedAmount ?? 0;
    if (!claim || !Number.isSafeInteger(insurerPayableLimit) || insurerPayableLimit < 0 ||
        !Number.isSafeInteger(claim.acceptedAmount) || claim.acceptedAmount < 0 ||
        !Number.isSafeInteger(claim.rejectedAmount) || claim.rejectedAmount < 0 ||
        !Number.isSafeInteger(acceptedAmount) || !Number.isSafeInteger(rejectedAmount) ||
        acceptedAmount < 0 || rejectedAmount < 0 ||
        !Number.isSafeInteger(acceptedAmount + rejectedAmount) || acceptedAmount + rejectedAmount > insurerPayableLimit ||
        alreadyReceived === null || alreadyReceived > (claim.managerDecision === 'transfer_to_patient' || claim.managerDecision === 'discount' ? acceptedAmount : acceptedAmount + rejectedAmount)) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت مبالغ بیمه', 'مبالغ پذیرفته و ردشده نامعتبر هستند یا از سهم خالص قابل وصول بیمه بیشترند.', claimId, 'failure');
      return false;
    }
    const previousPatientCharge = claim.decisionAppliedToPatient ? claim.rejectedAmount : 0;
    const nextPatientCharge = claim.isInsuranceOnly ? 0 : (claim.decisionAppliedToPatient ? rejectedAmount : 0);
    const balanceDelta = nextPatientCharge - previousPatientCharge;
    if (balanceDelta !== 0) {
      const patient = getPatientByFileNumber(claim.fileNumber);
      if (!patient || !Number.isSafeInteger(patient.balance + balanceDelta)) return false;
      setPatients((prev) => prev.map((item) => item.id === patient.id ? { ...item, balance: item.balance + balanceDelta } : item));
      setActivePatient((prev) => prev?.id === patient.id ? { ...prev, balance: prev.balance + balanceDelta } : prev);
    }
    setClaims((prev) => prev.map((item) => item.id === claimId ? {
      ...item, acceptedAmount, rejectedAmount,
      ...(item.isInsuranceOnly ? { managerDecision: 'remain_receivable' as const, decisionAppliedToPatient: false } : {}),
      status: acceptedAmount > 0 && rejectedAmount === 0 ? 'accepted' : rejectedAmount > 0 ? 'rejected' : item.status,
    } : item));
    logAuditEvent('بیمه و تعرفه', 'ثبت مبالغ رسیدگی بیمه', `مبلغ تأیید: ${acceptedAmount}؛ مبلغ ردشده: ${rejectedAmount}`, claimId);
    return true;
  };

  const updateClaimDecision = (claimId: string, decision: 'transfer_to_patient' | 'discount' | 'remain_receivable', notes?: string): boolean => {
    if (!requireInsuranceActionPermission('approve_insurance', 'بیمه و تعرفه', 'تصمیم درباره کسورات بیمه')) return false;
    const claim = claims.find((item) => item.id === claimId);
    if (!claim) return false;
    const alreadyReceived = getInsuranceReceiptTotalByClaim(claimId);
    const acceptedAndRejected = claim.acceptedAmount + claim.rejectedAmount;
    const insurerPayableLimit = claim.expectedInsuranceAmount ?? claim.claimedAmount;
    const effectiveDecision = claim.isInsuranceOnly ? 'remain_receivable' : decision;
    const nextInsurerDue = claim.acceptedAmount + (effectiveDecision === 'remain_receivable' ? claim.rejectedAmount : 0);
    if (!['transfer_to_patient', 'discount', 'remain_receivable'].includes(decision) ||
        !Number.isSafeInteger(insurerPayableLimit) || insurerPayableLimit < 0 ||
        !Number.isSafeInteger(claim.acceptedAmount) || claim.acceptedAmount < 0 ||
        !Number.isSafeInteger(claim.rejectedAmount) || claim.rejectedAmount < 0 ||
        !Number.isSafeInteger(acceptedAndRejected) || acceptedAndRejected > insurerPayableLimit ||
        !Number.isSafeInteger(nextInsurerDue) || nextInsurerDue < 0 ||
        alreadyReceived === null || alreadyReceived > nextInsurerDue) {
      logAuditEvent('بیمه و تعرفه', 'رد تصمیم ناسازگار با وصول', 'وصول ثبت‌شده از مطالبات بیمه پس از این تصمیم بیشتر می‌شود؛ ابتدا نتیجه رسیدگی را اصلاح کنید.', claimId, 'failure');
      return false;
    }
    const patient = getPatientByFileNumber(claim.fileNumber);
    const previousPatientCharge = claim.decisionAppliedToPatient ? claim.rejectedAmount : 0;
    const nextPatientCharge = effectiveDecision === 'transfer_to_patient' ? claim.rejectedAmount : 0;
    const balanceDelta = nextPatientCharge - previousPatientCharge;
    if (balanceDelta !== 0) {
      if (!patient || !Number.isSafeInteger(patient.balance + balanceDelta)) {
        logAuditEvent('بیمه و تعرفه', 'رد اعمال کسورات روی بیمار', 'پرونده بیمار یافت نشد یا مانده حساب قابل محاسبه نیست.', claimId, 'failure');
        return false;
      }
      setPatients((prev) => prev.map((item) => item.id === patient.id ? { ...item, balance: item.balance + balanceDelta } : item));
      setActivePatient((prev) => prev?.id === patient.id ? { ...prev, balance: prev.balance + balanceDelta } : prev);
    }
    setClaims((prev) => prev.map((item) => item.id === claimId ? {
      ...item, managerDecision: effectiveDecision, decisionNotes: notes, decisionAppliedToPatient: effectiveDecision === 'transfer_to_patient',
    } : item));
    logAuditEvent('بیمه و تعرفه', 'تصمیم مدیر در مورد کسورات بیمه',
      claim.isInsuranceOnly ? 'خدمت فقط وصول از بیمه است؛ کسورات به بیمار منتقل نشد و برای پیگیری بیمه باقی ماند.' : effectiveDecision === 'transfer_to_patient' ? `کسورات ${claim.rejectedAmount} به بدهی بیمار منتقل شد.` : effectiveDecision === 'discount' ? 'کسورات به‌عنوان تخفیف مطب ثبت شد و به بدهی بیمار منتقل نشد.' : 'مبلغ ردشده در مطالبات بیمه برای پیگیری باقی ماند.',
      `سند ${claimId}`);
    return true;
  };

  const updateClaimReview = (
    claimId: string,
    acceptedAmount: number,
    rejectedAmount: number,
    decision: 'transfer_to_patient' | 'discount' | 'remain_receivable',
    notes?: string,
    receipt?: { amount: number; dateJalali: string; method: string; trackingNumber?: string; note?: string }
  ): boolean => {
    const claim = claims.find((item) => item.id === claimId);
    if (!claim) return false;
    const insurerPayableLimit = claim.expectedInsuranceAmount ?? claim.claimedAmount ?? 0;
    if (!Number.isSafeInteger(insurerPayableLimit) || insurerPayableLimit < 0 ||
        !Number.isSafeInteger(acceptedAmount) || !Number.isSafeInteger(rejectedAmount) ||
        acceptedAmount < 0 || rejectedAmount < 0 ||
        !Number.isSafeInteger(acceptedAmount + rejectedAmount) || acceptedAmount + rejectedAmount > insurerPayableLimit ||
        !['transfer_to_patient', 'discount', 'remain_receivable'].includes(decision)) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت نتیجه رسیدگی بیمه', 'مبالغ پذیرفته و ردشده نامعتبر هستند یا از مبلغ مطالبه بیشترند.', claimId, 'failure');
      return false;
    }
    const effectiveDecision = claim.isInsuranceOnly ? 'remain_receivable' : decision;
    const safeNotes = typeof notes === 'string' ? notes.trim().slice(0, 1000) : '';
    const reviewChanged = claim.acceptedAmount !== acceptedAmount ||
      claim.rejectedAmount !== rejectedAmount ||
      claim.managerDecision !== effectiveDecision ||
      (claim.decisionNotes || '') !== safeNotes;
    const receiptAmount = receipt?.amount ?? 0;
    if (reviewChanged &&
        !requireInsuranceActionPermission('approve_insurance', 'بیمه و تعرفه', 'تأیید یا رد نتیجه رسیدگی بیمه')) return false;
    if (receiptAmount > 0 &&
        !requireInsuranceActionPermission('receive_insurance_payments', 'بیمه و تعرفه', 'ثبت وصول واقعی از بیمه')) return false;
    if (!reviewChanged && receiptAmount === 0) return false;

    const alreadyReceived = getInsuranceReceiptTotalByClaim(claimId);
    const insurerDue = acceptedAmount + (effectiveDecision === 'remain_receivable' ? rejectedAmount : 0);
    if (!Number.isSafeInteger(receiptAmount) || receiptAmount < 0 ||
        alreadyReceived === null || !Number.isSafeInteger(alreadyReceived + receiptAmount) ||
        alreadyReceived + receiptAmount > insurerDue) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت وصول بیمه', 'مبلغ وصولی نمی‌تواند از مانده مبلغ قابل وصول بیمه بیشتر باشد.', claimId, 'failure');
      return false;
    }
    if (receiptAmount > 0) {
      const normalizedDate = toEnglishDigits(receipt?.dateJalali || '').trim();
      const [year, month, day] = normalizedDate.split('/').map(Number);
      try { jalaliToGregorian(year, month, day); } catch {
        logAuditEvent('بیمه و تعرفه', 'رد تاریخ وصول بیمه', 'تاریخ وصول شمسی معتبر نیست.', claimId, 'failure');
        return false;
      }
      if (!receipt?.method?.trim() || !isCurrentWorkDayOpen) return false;
    }
    if (isDuplicateSubmission(JSON.stringify(['claim-review', claimId, acceptedAmount, rejectedAmount, decision, notes || '', receiptAmount, receipt?.dateJalali || '', receipt?.method || '', receipt?.trackingNumber || '']))) {
      logAuditEvent('بیمه و تعرفه', 'رد ثبت تکراری نتیجه بیمه', 'درخواست یکسان نتیجه رسیدگی در فاصله کوتاه دوباره ارسال شد.', claimId, 'failure');
      return false;
    }
    const patient = getPatientByFileNumber(claim.fileNumber);
    const previousPatientCharge = claim.decisionAppliedToPatient ? claim.rejectedAmount : 0;
    const nextPatientCharge = effectiveDecision === 'transfer_to_patient' ? rejectedAmount : 0;
    const balanceDelta = reviewChanged ? nextPatientCharge - previousPatientCharge : 0;
    if (balanceDelta !== 0 && (!patient || !Number.isSafeInteger(patient.balance + balanceDelta))) {
      logAuditEvent('بیمه و تعرفه', 'رد اعمال کسورات روی بیمار', 'پرونده بیمار یافت نشد یا مانده حساب قابل محاسبه نیست.', claimId, 'failure');
      return false;
    }
    let newReceipt: InsuranceReceiptRecord | null = null;
    if (receiptAmount > 0 && receipt) {
      const treatment = isPackagedDesktopRuntime() && window.clinicStorage?.getClaimTreatmentSync
        ? window.clinicStorage.getClaimTreatmentSync(claim.id)
        : treatments.find((item) => item.id === claim.treatmentId);
      newReceipt = {
        id: createRecordId('insrec'),
        claimId, treatmentId: claim.treatmentId, doctorId: treatment?.doctorId || '',
        doctorName: treatment?.doctorName || '', fileNumber: claim.fileNumber, patientName: claim.patientName,
        insurerId: claim.insurerId, insurerName: claim.insurerName, amount: receiptAmount,
        dateJalali: toEnglishDigits(receipt.dateJalali).trim(), method: receipt.method.trim(),
        trackingNumber: receipt.trackingNumber?.trim() || undefined, note: receipt.note?.trim() || undefined,
        createdBy: currentUser?.fullName || 'کاربر بیمه',
      };
    }
    if (balanceDelta !== 0 && patient) {
      setPatients((prev) => prev.map((item) => item.id === patient.id ? { ...item, balance: item.balance + balanceDelta } : item));
      setActivePatient((prev) => prev?.id === patient.id ? { ...prev, balance: prev.balance + balanceDelta } : prev);
    }
    if (newReceipt) setInsuranceReceipts((previous) =>
      isPackagedDesktopRuntime() ? [newReceipt!, ...previous].slice(0, 200) : [newReceipt!, ...previous]
    );
    const receivedAfter = alreadyReceived + receiptAmount;
    if (reviewChanged) {
      const nextStatus: InsuranceClaim['status'] = insurerDue > 0 && receivedAfter >= insurerDue
        ? 'paid' : rejectedAmount > 0 ? 'rejected' : acceptedAmount > 0 ? 'accepted' : 'submitted';
      setClaims((prev) => prev.map((item) => item.id === claimId ? {
        ...item, acceptedAmount, rejectedAmount, status: nextStatus, managerDecision: effectiveDecision,
        decisionDateJalali: getCurrentJalaliDate(), decisionAppliedToPatient: effectiveDecision === 'transfer_to_patient', decisionNotes: safeNotes,
      } : item));
      logAuditEvent('بیمه و تعرفه', 'ثبت تصمیم رسیدگی بیمه',
        claim.isInsuranceOnly
          ? `خدمت فقط وصول از بیمه: تأیید ${acceptedAmount}؛ کسورات ${rejectedAmount} نزد بیمه باقی ماند و به بدهی بیمار منتقل نشد.`
          : effectiveDecision === 'transfer_to_patient'
            ? `تأیید: ${acceptedAmount}؛ کسورات ${rejectedAmount} به بدهی بیمار منتقل شد.`
            : effectiveDecision === 'discount'
              ? `تأیید: ${acceptedAmount}؛ کسورات ${rejectedAmount} بخشوده شد.`
              : `تأیید: ${acceptedAmount}؛ کسورات ${rejectedAmount} در مطالبات بیمه باقی ماند.`,
        claimId);
    }
    if (newReceipt) logAuditEvent('بیمه و تعرفه', 'ثبت وصول واقعی بیمه',
      `وصول جدید: ${receiptAmount}؛ مجموع وصول: ${receivedAfter} از ${insurerDue}.`, claimId);
    return true;
  };



  const closeInsuranceClaim = (claimId: string): boolean => {
    if (!requireInsuranceActionPermission('approve_insurance', 'بیمه و تعرفه', 'بستن و نهایی‌سازی پرونده مطالبه بیمه')) return false;
    const claim = claims.find((item) => item.id === claimId);
    if (!claim || claim.isClosed) return false;
    const closedAtJalali = getCurrentJalaliDate();
    setClaims((previous) => previous.map((item) => item.id === claimId
      ? { ...item, isClosed: true, closedAtJalali, closedBy: currentUser?.fullName || 'کاربر سیستم' }
      : item));
    logAuditEvent('بیمه و حسابداری', 'بستن پرونده مطالبه بیمه', 'پرونده از کارتابل بیمه خارج شد و سوابق و مانده مالی آن در حسابداری حفظ شد.', 'سند ' + claimId);
    return true;
  };

  // Update claim photo persistent checkboxes (Section 14.9)
  const updateClaimPhotos = (claimId: string, updates: { preOpPhotoReceived?: boolean; postOpPhotoReceived?: boolean; cbctPhotoReceived?: boolean }) => {
    if (!requireInsuranceActionPermission('submit_insurance_claims', 'بیمه و تعرفه', 'به‌روزرسانی وضعیت مدارک')) return;
    const claim = claims.find((item) => item.id === claimId);
    const allowedFields = ['preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived'] as const;
    const entries = Object.entries(updates);
    if (!claim || entries.length === 0 ||
        entries.some(([key, value]) => !allowedFields.includes(key as typeof allowedFields[number]) || typeof value !== 'boolean')) {
      logAuditEvent('بیمه و تعرفه', 'رد به‌روزرسانی مدارک نامعتبر', 'پرونده بیمه یا وضعیت مدارک معتبر نیست.', claimId, 'failure');
      return;
    }
    const safeUpdates = Object.fromEntries(entries) as Pick<InsuranceClaim, 'preOpPhotoReceived' | 'postOpPhotoReceived' | 'cbctPhotoReceived'>;
    setClaims((prev) => prev.map((item) => item.id === claimId ? { ...item, ...safeUpdates } : item));
    logAuditEvent('بیمه و تعرفه', 'به‌روزرسانی وضعیت تصاویر مدارک', 'وضعیت تصاویر قبل از درمان، پایان کار یا CBCT به‌روزرسانی شد.', `سند ${claimId}`);
  };

  // Store required-document status on the referral itself so it exists even before services are registered.
  const updateReferralLetterMaterials = (
    patientId: string,
    referralLetterId: string,
    updates: { preOpPhotoReceived?: boolean; postOpPhotoReceived?: boolean; cbctPhotoReceived?: boolean },
  ): boolean => {
    if (!requireInsuranceActionPermission('submit_insurance_claims', 'بیمه و تعرفه', 'به‌روزرسانی مدارک معرفی‌نامه')) return false;
    const patient = getPatientById(patientId);
    const letter = patient?.isActive ? patient.referralLetters?.find((item) => item.id === referralLetterId) : undefined;
    const allowedFields = ['preOpPhotoReceived', 'postOpPhotoReceived', 'cbctPhotoReceived'] as const;
    const entries = Object.entries(updates);
    if (!patient || !letter || entries.length === 0 ||
        entries.some(([key, value]) => !allowedFields.includes(key as typeof allowedFields[number]) || typeof value !== 'boolean')) {
      logAuditEvent('بیمه و تعرفه', 'رد به‌روزرسانی مدارک معرفی‌نامه', 'پرونده، معرفی‌نامه یا وضعیت مدارک معتبر نیست.', referralLetterId, 'failure');
      return false;
    }
    const safeUpdates = Object.fromEntries(entries) as Pick<PatientReferralLetter, 'preOpPhotoReceived' | 'postOpPhotoReceived' | 'cbctPhotoReceived'>;
    const updateLetters = (record: Patient) => ({
      ...record,
      referralLetters: (record.referralLetters ?? []).map((item) => item.id === referralLetterId ? { ...item, ...safeUpdates } : item),
    });
    const updatedPatient = updateLetters(patient);
    cachePatientRecord(updatedPatient);
    setActivePatient((previous) => previous?.id === patientId ? updateLetters(previous) : previous);
    logAuditEvent('بیمه و تعرفه', 'به‌روزرسانی مدارک معرفی‌نامه', 'وضعیت عکس قبل، عکس بعد یا CBCT مستقیماً روی معرفی‌نامه ذخیره شد.', 'معرفی‌نامه ' + letter.number);
    return true;
  };

  // Submit claim batch (Section 14.9)
  const submitClaimBatch = (claimIds: string[], batchNo: string): boolean => {
    if (!requireInsuranceActionPermission('submit_insurance_claims', 'بیمه و تعرفه', 'ارسال دسته‌ای پرونده‌ها')) return false;
    const safeBatchNo = typeof batchNo === 'string' ? batchNo.trim().slice(0, 100) : '';
    const uniqueClaimIds = Array.isArray(claimIds) ? [...new Set(claimIds.filter((id) => typeof id === 'string'))] : [];
    const selectedClaims = uniqueClaimIds.map((id) => claims.find((claim) => claim.id === id));
    const batchInsurerId = selectedClaims[0]?.insurerId;
    const batchNumberAlreadyUsed = claims.some((claim) =>
      claim.submissionStatus === 'submitted' &&
      claim.insurerId === batchInsurerId &&
      claim.submissionBatchNo?.trim() === safeBatchNo
    );
    if (!safeBatchNo || uniqueClaimIds.length === 0 || uniqueClaimIds.length !== claimIds.length ||
        selectedClaims.some((claim) => !claim || claim.submissionStatus === 'submitted' || claim.insurerId !== batchInsurerId) ||
        batchNumberAlreadyUsed) {
      logAuditEvent('بیمه و تعرفه', 'رد ارسال دسته‌ای نامعتبر', 'شماره دسته تکراری/خالی است، بیمه اقلام یکسان نیست یا پرونده تکراری/ناموجود/ارسال‌شده است.', undefined, 'failure');
      return false;
    }
    const submittedAt = getCurrentJalaliDate();
    setClaims((prev) =>
      prev.map((claim) =>
        uniqueClaimIds.includes(claim.id)
          ? {
              ...claim,
              submissionStatus: 'submitted',
              submissionDateJalali: submittedAt,
              submittedBy: currentUser ? currentUser.fullName : 'کاربر بیمه',
              submissionBatchNo: safeBatchNo,
            }
          : claim
      )
    );
    logAuditEvent('بیمه و تعرفه', 'ارسال پرونده‌ها به بیمه', `ارسال ${uniqueClaimIds.length} پرونده با شناسه دسته ${safeBatchNo}`);
    return true;
  };

  // Expenses
  const addExpense = (expData: Omit<ExpenseRecord, 'id' | 'createdBy'>): ExpenseRecord | null => {
    if (!requireAnyPermission(['create_expenses', 'manage_expenses'], 'حسابداری', 'ثبت هزینه')) return null;
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('حسابداری', 'رد ثبت هزینه', 'روز کاری بسته است؛ ثبت هزینه جدید مجاز نیست.', undefined, 'failure');
      return null;
    }
    const validationError = validateExpenseAmounts(expData);
    const activeExpenseCategories = configurableOptions
      .filter((option) => option.categoryKey === 'expenseCategory' && option.isActive)
      .map((option) => option.label);
    const activePaymentMethods = configurableOptions
      .filter((option) => option.categoryKey === 'paymentMethod' && option.isActive)
      .map((option) => option.label);
    if (validationError || !activeExpenseCategories.includes(expData.category) || !activePaymentMethods.includes(expData.method)) {
      logAuditEvent('حسابداری', 'رد ثبت هزینه نامعتبر', validationError || 'سرفصل هزینه یا روش پرداخت فعال و تعریف‌شده نیست.', undefined, 'failure');
      return null;
    }
    if (isDuplicateSubmission(JSON.stringify(['expense', expData.dateJalali, expData.category, expData.amount, expData.method, expData.description]))) {
      logAuditEvent('حسابداری', 'رد ثبت تکراری هزینه', 'درخواست یکسان ثبت هزینه در فاصله کوتاه دوباره ارسال شد.', expData.category, 'failure');
      return null;
    }
    const newExp: ExpenseRecord = {
      ...expData,
      id: createRecordId('exp'),
      createdBy: currentUser ? currentUser.fullName : 'حسابدار',
    };
    setExpenses((prev) => isPackagedDesktopRuntime() ? [newExp, ...prev].slice(0, 200) : [newExp, ...prev]);
    logAuditEvent('حسابداری', 'ثبت هزینه جدید', 'هزینه جدید ثبت شد؛ شرح و مبلغ در گزارش ممیزی ذخیره نمی‌شود', `شناسه هزینه ${newExp.id}`);
    return newExp;
  };

  // Staff & Shifts (Section 4.10 & 14.13)
  const addStaff = (staffData: Omit<Staff, 'id'>): Staff | null => {
    if (!requireAnyPermission(['create_staff', 'manage_staff'], 'مدیریت پرسنل', 'افزودن پرسنل')) return null;
    const normalizedStaff = normalizeAndValidateStaffRecord(staffData, staffList);
    if (!normalizedStaff) {
      logAuditEvent('مدیریت پرسنل', 'رد ثبت اطلاعات پرسنل نامعتبر', 'نام، شناسه، تاریخ شروع، مدل حقوق، مبلغ پایه، نقش یا درصد کارانه معتبر نیست.', undefined, 'failure');
      return null;
    }
    const newStaff: Staff = {
      ...normalizedStaff,
      id: createRecordId('staff'),
    };
    // Persist manager-created staff synchronously before the linked account IPC call.
    if (currentUser?.role === 'manager' && isPackagedDesktopRuntime()) {
      try {
        window.clinicStorage?.setItem('staff', JSON.stringify([newStaff, ...staffList]));
      } catch {
        logAuditEvent('مدیریت پرسنل', 'خطای ذخیره فوری پرسنل', 'ذخیره پرسنل برای اتصال حساب جدید ناموفق بود.', 'شناسه ' + newStaff.id, 'failure');
        return null;
      }
    }
    const nextStaffList = [newStaff, ...staffListRef.current];
    staffListRef.current = nextStaffList;
    setStaffList(nextStaffList);
    logAuditEvent('مدیریت پرسنل', 'افزودن پرسنل جدید', `پرسنل با نقش ${newStaff.role} ثبت شد`, `شناسه پرسنلی ${newStaff.id}`);
    return redactStaffForPermission(currentUser, newStaff);
  };

  const updateStaff = (id: string, updates: Partial<Staff>): boolean => {
    const payrollFields = new Set<keyof Staff>([
      'payModel', 'baseRate', 'overtimeRate', 'doctorCommissionRate', 'doctorCommissionRates',
      'doctorCommissionRateHistory', 'insuranceCommissionBasis', 'doctorCommissionSchedules', 'bankInfo',
    ]);
    const updateKeys = Object.keys(updates) as (keyof Staff)[];
    const hasPayrollUpdates = updateKeys.some(key => payrollFields.has(key));
    const hasProfileUpdates = updateKeys.some(key => !payrollFields.has(key));
    if (hasPayrollUpdates && !hasPermission(currentUser, 'edit_payroll')) {
      logAuditEvent('حقوق و دستمزد', 'رد ویرایش مشخصات مالی پرسنل', 'برای تغییر مدل حقوق، نرخ پرداخت، کارانه یا اطلاعات بانکی مجوز مستقل ویرایش حقوق لازم است.', id, 'failure');
      return false;
    }
    if (updates.status === 'inactive') {
      if (!requireAnyPermission(['delete_staff', 'manage_staff'], 'مدیریت پرسنل', 'غیرفعال‌سازی پرسنل')) return false;
      if (hasProfileUpdates && updateKeys.some(key => key !== 'status' && !payrollFields.has(key)) &&
          !requireAnyPermission(['edit_staff', 'manage_staff'], 'مدیریت پرسنل', 'ویرایش هم‌زمان مشخصات پرسنل')) return false;
    } else if (hasProfileUpdates && !requireAnyPermission(['edit_staff', 'manage_staff'], 'مدیریت پرسنل', 'ویرایش پرسنل')) return false;
    if (!hasProfileUpdates && !hasPayrollUpdates) return false;
    const existing = staffList.find((staff) => staff.id === id);
    if (!existing) return false;
    const linkedAccount = users.find((user) => user.staffId === id);
    if (linkedAccount?.isActive && updates.status !== undefined && updates.status !== 'active') {
      logAuditEvent('مدیریت پرسنل', 'رد غیرفعال‌سازی پرسنل دارای حساب فعال', 'ابتدا حساب ورود این پرسنل را غیرفعال کنید.', id, 'failure');
      return false;
    }
    if (linkedAccount && updates.role !== undefined && updates.role !== linkedAccount.role) {
      logAuditEvent('مدیریت پرسنل', 'رد تغییر نقش پرسنل متصل', 'برای جلوگیری از ناسازگاری نقش حساب ورود، ابتدا اتصال حساب باید توسط مدیر اصلاح شود.', id, 'failure');
      return false;
    }
    if (linkedAccount && updates.fullName !== undefined &&
        updates.fullName.trim().toLocaleLowerCase('fa-IR') !== existing.fullName.trim().toLocaleLowerCase('fa-IR')) {
      logAuditEvent('مدیریت پرسنل', 'رد تغییر نام پرسنل متصل به حساب', 'برای جلوگیری از قطع دسترسی حساب کاربری، تغییر نام پرسنل دارای حساب ورود تا زمان فراهم شدن ویرایش هم‌زمان هویت حساب مسدود است.', id, 'failure');
      return false;
    }
    const { id: _staffId, ...mergedData } = { ...existing, ...updates };
    if (existing.role === 'doctor' && (updates.doctorCommissionRates || updates.doctorCommissionRate !== undefined || updates.insuranceCommissionBasis || updates.doctorCommissionSchedules)) {
      const effectiveFrom = toEnglishDigits(getCurrentJalaliDate()).slice(0, 7);
      const priorRates = existing.doctorCommissionRates || { free: existing.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE, franchise: existing.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE, insurance: existing.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE };
      const nextRates = mergedData.doctorCommissionRates || priorRates;
      const history = [...(existing.doctorCommissionRateHistory || [])];
      if (history.length === 0) {
        history.push({
          effectiveFrom: toEnglishDigits(existing.startDateJalali).slice(0, 7),
          rates: { ...priorRates },
          insuranceBasis: existing.insuranceCommissionBasis || 'receipts',
          schedules: existing.doctorCommissionSchedules || { free: 'monthly', franchise: 'monthly', insurance: 'quarterly' },
        });
      }
      const withoutCurrentMonth = history.filter((entry) => entry.effectiveFrom !== effectiveFrom);
      withoutCurrentMonth.push({
        effectiveFrom,
        rates: { ...nextRates },
        insuranceBasis: mergedData.insuranceCommissionBasis || existing.insuranceCommissionBasis || 'receipts',
        schedules: mergedData.doctorCommissionSchedules || existing.doctorCommissionSchedules || { free: 'monthly', franchise: 'monthly', insurance: 'quarterly' },
      });
      const orderedHistory = withoutCurrentMonth.sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom));
      mergedData.doctorCommissionRateHistory = orderedHistory;
    }
    const normalizedStaff = normalizeAndValidateStaffRecord(mergedData, staffList, id);
    if (!normalizedStaff) {
      logAuditEvent('مدیریت پرسنل', 'رد ویرایش اطلاعات پرسنل نامعتبر', 'نام، شناسه، تاریخ شروع، مدل حقوق، مبلغ پایه، نقش یا درصد کارانه معتبر نیست.', id, 'failure');
      return false;
    }
    setStaffList((prev) => prev.map((staff) => (staff.id === id ? { ...normalizedStaff, id } : staff)));
    logAuditEvent('مدیریت پرسنل', 'ویرایش اطلاعات پرسنل', `شناسه پرسنلی ${id}`);
    return true;
  };

  const addPayrollAdjustment = (staffId: string, adjustmentData: Omit<import('../types').StaffPayrollAdjustment, 'id' | 'createdBy'>): boolean => {
    if (!currentUser || !canExposeClinicData || !(currentUser.role === 'manager' || hasPermission(currentUser, 'manage_payroll_adjustments'))) {
      logAuditEvent('حقوق و دستمزد', 'رد ثبت قلم فیش حقوقی', 'مجوز ثبت جزئیات فیش حقوقی وجود ندارد.', staffId, 'failure');
      return false;
    }
    const staff = staffList.find((item) => item.id === staffId && item.status === 'active');
    const date = toEnglishDigits(adjustmentData.dateJalali || '').trim();
    const dateParts = date.split('/').map(Number);
    const allowedCategories = ['fine', 'personal_service', 'family_service', 'bonus', 'other'];
    if (!staff || !Number.isSafeInteger(adjustmentData.amount) || adjustmentData.amount <= 0 ||
        !adjustmentData.reason?.trim() || !/^[0-9]{4}\/[0-9]{2}\/[0-9]{2}$/.test(date) ||
        !allowedCategories.includes(adjustmentData.category) || !['addition', 'deduction'].includes(adjustmentData.direction) ||
        !dateParts.every(Number.isInteger)) {
      logAuditEvent('حقوق و دستمزد', 'رد ثبت قلم فیش نامعتبر', 'نوع، تاریخ، مبلغ یا شرح قلم حقوقی معتبر نیست.', staffId, 'failure');
      return false;
    }
    try { jalaliToGregorian(dateParts[0], dateParts[1], dateParts[2]); } catch { return false; }
    const adjustment = {
      ...adjustmentData,
      deductFromSalary: adjustmentData.direction === 'deduction' ? Boolean(adjustmentData.deductFromSalary) : undefined,
      dateJalali: date,
      reason: adjustmentData.reason.trim().slice(0, 500),
      id: createRecordId('payroll'),
      createdBy: currentUser.fullName,
    };
    setStaffList((previous) => previous.map((item) => item.id === staffId
      ? { ...item, payrollAdjustments: [adjustment, ...(item.payrollAdjustments || [])] }
      : item));
    logAuditEvent('حقوق و دستمزد', 'ثبت قلم فیش حقوقی', `یک قلم ${adjustment.direction === 'deduction' ? 'کسری' : 'افزایشی'} برای ${staff.fullName} ثبت شد.`, staffId);
    return true;
  };

  const addStaffPayrollPayment = (staffId: string, periodKey: string, amount: number, method: string, note?: string): boolean => {
    if (!hasPermission(currentUser, 'create_payroll_payments')) { logAuditEvent('حقوق و دستمزد', 'رد واریز حقوق فاقد مجوز', 'برای ثبت واریز حقوق، مجوز مستقل لازم است.', staffId, 'failure'); return false; }
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('حقوق و دستمزد', 'رد واریز حقوق', 'روز کاری بسته است؛ ثبت واریز جدید مجاز نیست.', staffId, 'failure');
      return false;
    }
    const staff = staffList.find((item) => item.id === staffId && item.status === 'active' && item.role !== 'doctor');
    const normalizedPeriod = toEnglishDigits(periodKey || '').trim();
    const safeMethod = typeof method === 'string' ? method.trim() : '';
    const activeMethods = configurableOptions.filter((option) => option.categoryKey === 'paymentMethod' && option.isActive).map((option) => option.label);
    const currentPayrollMonth = toEnglishDigits(getCurrentJalaliDate()).slice(0, 7);
    const previouslyPaidMonths = (staff?.payrollPayments || [])
      .map((payment) => toEnglishDigits(payment.periodKey || '').trim())
      .filter((month) => /^\d{4}\/(0[1-9]|1[0-2])$/.test(month))
      .sort();
    const latestPaidMonth = previouslyPaidMonths[previouslyPaidMonths.length - 1];
    const firstAllowedMonth = latestPaidMonth || toEnglishDigits(staff?.startDateJalali || currentPayrollMonth).slice(0, 7);
    const [firstYear, firstMonth] = firstAllowedMonth.split('/').map(Number);
    const nextAllowedMonth = firstMonth === 12 ? (firstYear + 1) + '/01' : firstYear + '/' + String(firstMonth + 1).padStart(2, '0');
    const lastAllowedMonth = nextAllowedMonth > currentPayrollMonth ? currentPayrollMonth : nextAllowedMonth;
    if (!staff || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(normalizedPeriod) ||
        normalizedPeriod < firstAllowedMonth || normalizedPeriod > lastAllowedMonth ||
        !Number.isSafeInteger(amount) || amount <= 0 || !activeMethods.includes(safeMethod)) {
      logAuditEvent('حقوق و دستمزد', 'رد واریز حقوق نامعتبر', 'پرداخت فقط برای آخرین ماه دارای پرداخت یا ماه بلافاصله بعد از آن مجاز است؛ ثبت ماه‌های جلوتر باعث قفل شدن ماه‌های عقب‌مانده می‌شود.', staffId, 'failure');
      return false;
    }
    const safeNote = typeof note === 'string' ? note.trim().slice(0, 300) : '';
    if (isDuplicateSubmission(JSON.stringify(['staff-payroll', staffId, normalizedPeriod, amount, safeMethod, safeNote]))) {
      logAuditEvent('حقوق و دستمزد', 'رد واریز تکراری حقوق', 'درخواست یکسان واریز حقوق دوباره ارسال شد.', staff.fullName, 'failure');
      return false;
    }
    const payment = {
      id: createRecordId('salary'),
      periodKey: normalizedPeriod,
      amount,
      paidAtJalali: toEnglishDigits(getCurrentJalaliDate()),
      paidBy: currentUser?.fullName || 'مدیر مطب',
      method: safeMethod,
      note: safeNote || undefined,
    };
    setStaffList((previous) => previous.map((item) => item.id === staffId
      ? { ...item, payrollPayments: [payment, ...(item.payrollPayments || [])] }
      : item));
    const expense: ExpenseRecord = {
      id: `exp_salary_${payment.id}`,
      dateJalali: payment.paidAtJalali,
      category: 'پرداخت حقوق پرسنل',
      amount,
      method: safeMethod,
      description: `واریز حقوق ${staff.fullName} برای دوره ${normalizedPeriod}${safeNote ? ' - ' + safeNote : ''}`,
      createdBy: payment.paidBy,
    };
    setExpenses((previous) => isPackagedDesktopRuntime() ? [expense, ...previous].slice(0, 200) : [expense, ...previous]);
    logAuditEvent('حقوق و دستمزد', 'ثبت واریز حقوق پرسنل', `واریز حقوق ${staff.fullName} برای دوره ${normalizedPeriod} ثبت شد.`, payment.id);
    return true;
  };

  const setPayrollAdjustmentDeduction = (staffId: string, adjustmentId: string, deductFromSalary: boolean): boolean => {
    if (!canExposeClinicData || !(currentUser?.role === 'manager' || hasPermission(currentUser, 'approve_payroll'))) {
      logAuditEvent('حقوق و دستمزد', 'رد تصمیم قلم فیش', 'مجوز تصمیم‌گیری درباره کسر از حقوق وجود ندارد.', staffId, 'failure');
      return false;
    }
    const staff = staffList.find((item) => item.id === staffId);
    const adjustment = staff?.payrollAdjustments?.find((item) => item.id === adjustmentId && item.direction === 'deduction');
    if (!staff || !adjustment || typeof deductFromSalary !== 'boolean') return false;
    setStaffList((previous) => previous.map((item) => item.id === staffId
      ? { ...item, payrollAdjustments: (item.payrollAdjustments || []).map((row) => row.id === adjustmentId ? { ...row, deductFromSalary } : row) }
      : item));
    logAuditEvent('حقوق و دستمزد', 'تصمیم درباره کسر قلم از حقوق', deductFromSalary ? 'کسر این قلم از حقوق تأیید شد.' : 'کسر این قلم از حقوق رد یا لغو شد.', `پرسنل ${staff.fullName} · قلم ${adjustmentId}`);
    return true;
  };

  const addShift = (sData: Omit<StaffShift, 'id' | 'createdBy'>): StaffShift | null => {
    if (!requireAnyPermission(['create_shifts', 'manage_shifts'], 'مدیریت پرسنل', 'ثبت شیفت')) return null;
    const assistant = staffList.find((member) => member.id === sData.staffId && member.role === 'assistant' && member.status === 'active');
    const normalizedDate = toEnglishDigits(sData.dateJalali).trim();
    const [year, month, day] = normalizedDate.split('/').map(Number);
    try { jalaliToGregorian(year, month, day); } catch { return null; }
    const normalizeTime = (value: string) => toEnglishDigits(value || '').trim();
    const startTime = normalizeTime(sData.startTime);
    const endTime = normalizeTime(sData.endTime);
    const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    const startMinutes = timePattern.test(startTime) ? Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5)) : -1;
    const endMinutes = timePattern.test(endTime) ? Number(endTime.slice(0, 2)) * 60 + Number(endTime.slice(3, 5)) : -1;
    const suppliedDoctorIds = Array.isArray(sData.doctorIds) ? sData.doctorIds : [];
    const doctorIds = [...new Set(suppliedDoctorIds)];
    const doctors = doctorIds.map((doctorId) => staffList.find((member) => member.id === doctorId && member.role === 'doctor' && member.status === 'active'));
    const assistantHasOverlap = shifts.some((shift) => {
      if (shift.staffId !== sData.staffId || toEnglishDigits(shift.dateJalali) !== normalizedDate) return false;
      const existingStart = normalizeTime(shift.startTime);
      const existingEnd = normalizeTime(shift.endTime);
      if (!timePattern.test(existingStart) || !timePattern.test(existingEnd)) return false;
      const existingStartMinutes = Number(existingStart.slice(0, 2)) * 60 + Number(existingStart.slice(3, 5));
      const existingEndMinutes = Number(existingEnd.slice(0, 2)) * 60 + Number(existingEnd.slice(3, 5));
      return startMinutes < existingEndMinutes && existingStartMinutes < endMinutes;
    });
    if (!assistant || !timePattern.test(startTime) || !timePattern.test(endTime) ||
        startMinutes < 0 || endMinutes <= startMinutes || doctorIds.length < 1 || doctorIds.length > 2 ||
        doctorIds.length !== suppliedDoctorIds.length || doctors.some((doctor) => !doctor) ||
        sData.shiftUnits !== doctorIds.length || assistantHasOverlap ||
        !Number.isSafeInteger(sData.overtimeHours) || sData.overtimeHours < 0 || sData.overtimeHours > 24 ||
        !['present', 'absent', 'leave', 'delay'].includes(sData.presence)) {
      logAuditEvent('مدیریت پرسنل', 'رد ثبت شیفت نامعتبر', assistantHasOverlap
        ? 'این دستیار در همین بازه زمانی شیفت دیگری دارد.'
        : 'دستیار، پزشک، تاریخ، ساعت یا واحد شیفت معتبر نیست.', undefined, 'failure');
      return null;
    }
    const newShift: StaffShift = {
      ...sData, dateJalali: normalizedDate, staffName: assistant.fullName, startTime, endTime,
      doctorIds, doctorNames: doctors.map((doctor) => doctor!.fullName),
      id: createRecordId('sh'),
      createdBy: currentUser ? currentUser.fullName : 'مسئول پرسنل',
    };
    setShifts((prev) => [newShift, ...prev]);
    logAuditEvent('مدیریت پرسنل', 'ثبت شیفت کاری', `شیفت با ${newShift.shiftUnits} واحد ثبت شد`, `شناسه شیفت ${newShift.id}`);
    return newShift;
  };

  const updateShiftPresence = (id: string, presence: StaffShift['presence']) => {
    if (!requireAnyPermission(['edit_shifts', 'manage_shifts'], 'مدیریت پرسنل', 'تغییر وضعیت حضور و غیاب')) return;
    if (!shifts.some((shift) => shift.id === id) || !['present', 'absent', 'leave', 'delay'].includes(presence)) return;
    setShifts((prev) => prev.map((s) => (s.id === id ? { ...s, presence } : s)));
    logAuditEvent('مدیریت پرسنل', 'تغییر وضعیت حضور و غیاب', `وضعیت به ${presence} تغییر یافت`, `شیفت ${id}`);
  };

  const updateShiftDate = (id: string, dateJalali: string): boolean => {
    if (!requireAnyPermission(['edit_shifts', 'manage_shifts'], 'مدیریت پرسنل', 'اصلاح تاریخ شیفت')) return false;
    const normalized = toEnglishDigits(dateJalali).trim();
    if (!/^\d{4}\/\d{2}\/\d{2}$/.test(normalized)) return false;
    const [year, month, day] = normalized.split('/').map(Number);
    try { jalaliToGregorian(year, month, day); } catch { return false; }
    const existing = shifts.find((shift) => shift.id === id);
    if (!existing || existing.dateJalali === normalized) return Boolean(existing);
    const timeToMinutes = (value: string): number | null => {
      const match = /^(?:[01]\d|2[0-3]):[0-5]\d$/.exec(toEnglishDigits(value || '').trim());
      return match ? Number(match[0].slice(0, 2)) * 60 + Number(match[0].slice(3, 5)) : null;
    };
    const start = timeToMinutes(existing.startTime);
    const end = timeToMinutes(existing.endTime);
    const conflict = shifts.some((shift) => {
      if (shift.id === id || shift.staffId !== existing.staffId || toEnglishDigits(shift.dateJalali) !== normalized) return false;
      const otherStart = timeToMinutes(shift.startTime);
      const otherEnd = timeToMinutes(shift.endTime);
      return start !== null && end !== null && otherStart !== null && otherEnd !== null &&
        start < otherEnd && otherStart < end;
    });
    if (conflict) {
      logAuditEvent('مدیریت پرسنل', 'رد تغییر تاریخ شیفت متداخل', 'دستیار در تاریخ انتخاب‌شده شیفت دیگری در همین بازه دارد.', id, 'failure');
      return false;
    }
    setShifts((prev) => prev.map((shift) => shift.id === id ? { ...shift, dateJalali: normalized } : shift));
    logAuditEvent('مدیریت پرسنل', 'اصلاح تاریخ شیفت', `تاریخ از ${existing.dateJalali} به ${normalized} تغییر کرد.`, id);
    return true;
  };

  const addDoctorPayrollPayment = (
    doctorId: string,
    periodKey: string,
    allocations: DoctorPayrollPayment['allocations'],
    method: string,
    purpose: string,
  ): boolean => {
    if (!requirePermission('settle_doctors', 'حقوق و دستمزد', 'ثبت پرداخت کارانه پزشک')) return false;
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('حقوق و دستمزد', 'رد پرداخت کارانه', 'روز کاری بسته است؛ ثبت پرداخت جدید مجاز نیست.', doctorId, 'failure');
      return false;
    }
    const doctor = staffList.find((person) => person.id === doctorId && person.role === 'doctor' && person.status === 'active');
    const normalizedPeriod = toEnglishDigits(periodKey || '').trim();
    const currentMonth = toEnglishDigits(getCurrentJalaliDate()).slice(0, 7);
    const previousPeriods = [
      ...doctorPayrollPayments.filter((payment) => payment.doctorId === doctorId).map((payment) => toEnglishDigits(payment.periodKey || '').trim()),
      ...doctorCommissionPayments.filter((payment) => payment.doctorId === doctorId).map((payment) => {
        if (payment.periodType === 'patient_month') return toEnglishDigits(payment.periodKey || '').trim();
        const [legacyYear, legacyQuarter] = payment.periodKey.split('-Q').map(Number);
        return legacyYear && legacyQuarter ? legacyYear + '/' + String(legacyQuarter * 3).padStart(2, '0') : '';
      }),
    ]
      .filter((month) => /^\d{4}\/(0[1-9]|1[0-2])$/.test(month))
      .sort();
    const latestPaidMonth = previousPeriods[previousPeriods.length - 1];
    const firstAllowedMonth = latestPaidMonth || toEnglishDigits(doctor?.startDateJalali || currentMonth).slice(0, 7);
    const [firstYear, firstMonth] = firstAllowedMonth.split('/').map(Number);
    const nextAllowedMonth = firstMonth === 12 ? (firstYear + 1) + '/01' : firstYear + '/' + String(firstMonth + 1).padStart(2, '0');
    const lastAllowedMonth = nextAllowedMonth > currentMonth ? currentMonth : nextAllowedMonth;
    const activeMethods = configurableOptions.filter((option) => option.categoryKey === 'paymentMethod' && option.isActive).map((option) => option.label);
    const safeMethod = typeof method === 'string' ? method.trim() : '';
    const safePurpose = typeof purpose === 'string' ? purpose.trim().slice(0, 300) : '';
    const validAllocations = Array.isArray(allocations) && allocations.length > 0 &&
      allocations.every((item) => item && ['free', 'franchise', 'insurance'].includes(item.bucket) &&
        Number.isSafeInteger(item.amount) && item.amount > 0);
    const allocationTotal = validAllocations ? sumSafeIntegerAmounts(allocations.map((item) => item.amount)) : null;
    if (!doctor || !/^\d{4}\/(0[1-9]|1[0-2])$/.test(normalizedPeriod) ||
        normalizedPeriod > currentMonth || (normalizedPeriod < firstAllowedMonth || normalizedPeriod > lastAllowedMonth) ||
        !validAllocations || allocationTotal === null || !safeMethod || !activeMethods.includes(safeMethod) || !safePurpose) {
      logAuditEvent('حقوق و دستمزد', 'رد پرداخت کارانه نامعتبر', 'پزشک، ماه، مبالغ تفکیک‌شده، روش یا شرح پرداخت معتبر نیست؛ ماه‌های قبل از آخرین پرداخت و ماه‌های آینده مجاز نیستند.', doctorId, 'failure');
      return false;
    }
    const safeAllocations = allocations.map((item) => ({ bucket: item.bucket, amount: item.amount }));
    const payment: DoctorPayrollPayment = {
      id: createRecordId('doctor-payroll'),
      doctorId,
      doctorName: doctor.fullName,
      periodKey: normalizedPeriod,
      paidAtJalali: toEnglishDigits(getCurrentJalaliDate()),
      paidBy: currentUser?.fullName || 'مدیر مطب',
      method: safeMethod,
      purpose: safePurpose,
      allocations: safeAllocations,
    };
    setDoctorPayrollPayments((previous) => [payment, ...previous]);
    setExpenses((previous) => [{
      id: 'exp_doctor_payroll_' + payment.id,
      dateJalali: payment.paidAtJalali,
      category: 'پرداخت حقوق و کارانه پزشکان',
      amount: allocationTotal,
      method: safeMethod,
      description: 'پرداخت به ' + doctor.fullName + ' بابت فیش ' + normalizedPeriod + ' · ' + safePurpose,
      createdBy: payment.paidBy,
    }, ...previous].slice(0, isPackagedDesktopRuntime() ? 200 : Number.MAX_SAFE_INTEGER));
    logAuditEvent('حقوق و دستمزد', 'ثبت پرداخت کارانه پزشک', 'پرداخت ' + allocationTotal + ' ریال برای ' + doctor.fullName + ' در فیش ' + normalizedPeriod + ' ثبت شد.', payment.id);
    return true;
  };

  const addDoctorCommissionPayment = (
    doctorId: string,
    periodType: DoctorCommissionPayment['periodType'],
    periodKey: string,
    amount: number,
    method: string,
    note?: string
  ): boolean => {
    if (!requirePermission('settle_doctors', 'کارانه پزشکان', 'ثبت پرداخت کارانه')) return false;
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('کارانه پزشکان', 'رد پرداخت در روز بسته', 'برای ثبت پرداخت کارانه، روز کاری باید باز باشد.', doctorId, 'failure');
      return false;
    }
    if (!Number.isSafeInteger(amount) || amount <= 0 || !['patient_month', 'insurance_quarter'].includes(periodType)) return false;
    const safeMethod = typeof method === 'string' ? method.trim().slice(0, 100) : '';
    const activePaymentMethods = configurableOptions
      .filter((option) => option.categoryKey === 'paymentMethod' && option.isActive)
      .map((option) => option.label);
    if (!safeMethod || !activePaymentMethods.includes(safeMethod)) {
      logAuditEvent('کارانه پزشکان', 'رد روش پرداخت نامعتبر', 'روش پرداخت انتخاب‌شده فعال یا تعریف‌شده نیست.', doctorId, 'failure');
      return false;
    }
    const doctor = staffList.find((person) => person.id === doctorId && person.role === 'doctor');
    if (!doctor) return false;
    const normalizedKey = toEnglishDigits(periodKey).trim();
    const validKey = periodType === 'patient_month'
      ? /^\d{4}\/(0[1-9]|1[0-2])$/.test(normalizedKey)
      : /^\d{4}-Q[1-4]$/.test(normalizedKey);
    if (!validKey) return false;
    const sqlCommissionTotals = periodType === 'patient_month' &&
      isPackagedDesktopRuntime() && window.clinicStorage?.getDoctorPatientCommissionTotalsSync
      ? window.clinicStorage.getDoctorPatientCommissionTotalsSync(doctorId, normalizedKey)
      : null;
    const commissionBase = periodType === 'patient_month'
      ? (sqlCommissionTotals?.commissionBase ?? getPatientCommissionBase(treatments, doctorId, normalizedKey))
      : getInsuranceCommissionBase(insuranceReceipts, doctorId, normalizedKey);
    const commissionRate = doctor.doctorCommissionRate ?? DEFAULT_DOCTOR_COMMISSION_RATE;
    if (!Number.isSafeInteger(commissionRate) || commissionRate < 0 || commissionRate > 100) {
      logAuditEvent('کارانه پزشکان', 'رد محاسبه کارانه', 'درصد کارانه ثبت‌شده برای پزشک معتبر نیست؛ ابتدا اطلاعات پرسنل را اصلاح کنید.', doctor.fullName, 'failure');
      return false;
    }
    const doctorDiscountTotal = periodType === 'patient_month'
      ? (sqlCommissionTotals?.doctorDiscountTotal ?? sumSafeIntegerAmounts(payments
          .filter((payment) => payment.discount > 0 &&
            (payment.discountCategory === 'doctor' || !payment.discountCategory) &&
            payment.discountDoctorId === doctorId &&
            toEnglishDigits(payment.dateJalali).startsWith(normalizedKey))
          .map((payment) => payment.discount)))
      : 0;
    if (doctorDiscountTotal === null) {
      logAuditEvent('کارانه پزشکان', 'رد محاسبه به دلیل تخفیف نامعتبر', 'مجموع تخفیف‌های سهم پزشک معتبر نیست؛ ابتدا سوابق پرداخت را بررسی کنید.', doctor.fullName, 'failure');
      return false;
    }
    const accrued = Math.max(0, calculateCommissionAccrual(commissionBase, commissionRate) - doctorDiscountTotal);
    const alreadyPaid = sumSafeIntegerAmounts(doctorCommissionPayments
      .filter((payment) => payment.doctorId === doctorId && payment.periodType === periodType && payment.periodKey === normalizedKey)
      .map((payment) => payment.amount));
    if (alreadyPaid === null) {
      logAuditEvent('کارانه پزشکان', 'رد تسویه با سابقه نامعتبر', 'مجموع پرداخت‌های قبلی کارانه معتبر نیست؛ ابتدا سابقه را بررسی کنید.', doctor.fullName, 'failure');
      return false;
    }
    if (amount > Math.max(0, accrued - alreadyPaid)) {
      logAuditEvent('کارانه پزشکان', 'رد پرداخت بیش از مانده', 'مبلغ پرداختی از مانده کارانه دوره بیشتر است.', doctor.fullName, 'failure');
      return false;
    }
    if (isDuplicateSubmission(JSON.stringify(['doctor-commission', doctorId, periodType, normalizedKey, amount, safeMethod, note || '']))) {
      logAuditEvent('کارانه پزشکان', 'رد پرداخت تکراری کارانه', 'درخواست یکسان پرداخت کارانه در فاصله کوتاه دوباره ارسال شد.', doctor.fullName, 'failure');
      return false;
    }
    const paidAtJalali = getCurrentJalaliDate();
    const paidBy = currentUser?.fullName || 'مدیر مطب';
    const payment: DoctorCommissionPayment = {
      id: createRecordId('dcpay'),
      doctorId,
      doctorName: doctor.fullName,
      periodType,
      periodKey: normalizedKey,
      amount,
      paidAtJalali,
      paidBy,
      method: safeMethod,
      note: note?.trim() || undefined,
    };
    const expense: ExpenseRecord = {
      id: `exp_commission_${payment.id}`,
      dateJalali: paidAtJalali,
      category: 'تسویه کارانه پزشکان',
      amount,
      method: safeMethod,
      description: `پرداخت کارانه ${doctor.fullName} برای دوره ${normalizedKey} (${periodType === 'patient_month' ? 'ماهانه' : 'فصلی'})${note?.trim() ? ' - ' + note.trim().slice(0, 300) : ''}`,
      createdBy: paidBy,
    };
    setDoctorCommissionPayments((previous) => [payment, ...previous]);
    setExpenses((previous) => isPackagedDesktopRuntime() ? [expense, ...previous].slice(0, 200) : [expense, ...previous]);
    logAuditEvent('کارانه پزشکان', 'ثبت پرداخت کارانه', `پرداخت ${amount} برای ${normalizedKey} / ${periodType} از روش ${safeMethod}`, doctor.fullName);
    return true;
  };

  // Inventory
  const addInventoryItem = (itemData: Omit<InventoryItem, 'id' | 'status'>): boolean => {
    if (!requirePermission('create_inventory_items', 'انبار', 'افزودن کالا') && !hasPermission(currentUser, 'manage_inventory')) return false;
    const cleanName = itemData.name?.trim();
    if (
      !cleanName ||
      hasDuplicateInventoryName(inventory, cleanName) ||
      !Number.isSafeInteger(itemData.quantity) ||
      itemData.quantity < 0 ||
      !Number.isSafeInteger(itemData.alertThreshold) ||
      itemData.alertThreshold < 0
    ) {
      logAuditEvent('انبار', 'رد ثبت کالای نامعتبر', 'نام کالا، موجودی اولیه یا حد هشدار معتبر نیست', undefined, 'failure');
      return false;
    }
    const status = itemData.quantity === 0 ? 'depleted' : itemData.quantity <= itemData.alertThreshold ? 'low' : 'normal';
    const newItem: InventoryItem = {
      ...itemData,
      name: cleanName,
      isActive: true,
      id: createRecordId('inv'),
      status,
      lastRestockedJalali: getCurrentJalaliDate(),
    };
    setInventory((prev) => [...prev, newItem]);
    logAuditEvent('انبار', 'افزودن کالا به انبار', newItem.name);
    return true;
  };

  const updateInventoryItem = (itemId: string, updates: Pick<InventoryItem, 'name' | 'category' | 'categoryLabel' | 'alertThreshold' | 'unit'>): boolean => {
    if (!requirePermission('edit_inventory_items', 'انبار', 'ویرایش کالا') && !hasPermission(currentUser, 'manage_inventory')) return false;
    const existing = inventory.find((item) => item.id === itemId && item.isActive !== false);
    const cleanName = typeof updates.name === 'string' ? updates.name.trim() : '';
    const cleanUnit = typeof updates.unit === 'string' ? updates.unit.trim().slice(0, 30) : '';
    if (!existing || !cleanName || !cleanUnit || !['consumables', 'tools'].includes(updates.category) ||
        !Number.isSafeInteger(updates.alertThreshold) || updates.alertThreshold < 0 ||
        hasDuplicateInventoryName(inventory, cleanName, itemId)) {
      logAuditEvent('انبار', 'رد ویرایش کالای نامعتبر', 'نام تکراری یا اطلاعات کالا معتبر نیست.', itemId, 'failure');
      return false;
    }
    const categoryLabel = updates.category === 'consumables' ? 'مواد مصرفی' : 'ابزار و تجهیزات';
    const status = existing.quantity === 0 ? 'depleted' : existing.quantity <= updates.alertThreshold ? 'low' : 'normal';
    setInventory((previous) => previous.map((item) => item.id === itemId ? {
      ...item, name: cleanName, category: updates.category, categoryLabel, alertThreshold: updates.alertThreshold, unit: cleanUnit, status,
    } : item));
    logAuditEvent('انبار', 'ویرایش کالای انبار', 'مشخصات کالا و حد هشدار تغییر کرد؛ موجودی از مسیر گردش مستقل است.', itemId);
    return true;
  };

  const deactivateInventoryItem = (itemId: string): boolean => {
    if (!requirePermission('delete_inventory_items', 'انبار', 'غیرفعال‌سازی کالا') && !hasPermission(currentUser, 'manage_inventory')) return false;
    const existing = inventory.find((item) => item.id === itemId && item.isActive !== false);
    if (!existing) return false;
    setInventory((previous) => previous.map((item) => item.id === itemId ? { ...item, isActive: false } : item));
    logAuditEvent('انبار', 'غیرفعال‌سازی کالای انبار', 'کالا از فهرست فعال کنار گذاشته شد؛ تاریخچه گردش‌ها حفظ شد.', itemId);
    return true;
  };

  const recordStockMovement = (itemId: string, type: 'in' | 'out', quantity: number, description: string): boolean => {
    if (!requirePermission('adjust_inventory', 'انبار', 'ثبت گردش کالا') && !hasPermission(currentUser, 'manage_inventory')) return false;
    if (!isCurrentWorkDayOpen) {
      logAuditEvent('انبار', 'رد گردش انبار', 'روز کاری بسته است؛ ثبت گردش جدید مجاز نیست.', itemId, 'failure');
      return false;
    }
    const targetItem = inventory.find((i) => i.id === itemId && i.isActive !== false);
    if (!targetItem) {
      logAuditEvent('انبار', 'خطای ثبت گردش کالا', 'قلم انتخاب‌شده در انبار وجود ندارد', itemId, 'failure');
      return false;
    }

    // Stock movements must be positive whole units; reject negative, fractional,
    // infinite and unsafe values before they can corrupt inventory balances.
    if ((type !== 'in' && type !== 'out') || !Number.isSafeInteger(quantity) || quantity <= 0) {
      logAuditEvent('انبار', 'خطای مقدار گردش کالا', `مقدار نامعتبر برای ${targetItem.name}: ${quantity}`, itemId, 'failure');
      return false;
    }

    // Prevent negative stock and integer overflow in either direction.
    if (type === 'out' && targetItem.quantity < quantity) {
      logAuditEvent('انبار', 'خطای کسری موجودی', `موجودی ناکافی برای ${targetItem.name}`, undefined, 'failure');
      return false;
    }

    if (isDuplicateSubmission(JSON.stringify(['stock-movement', itemId, type, quantity, getCurrentJalaliDate(), description || '']))) {
      logAuditEvent('انبار', 'رد گردش تکراری کالا', 'درخواست یکسان گردش کالا در فاصله کوتاه دوباره ارسال شد.', itemId, 'failure');
      return false;
    }
    const newQty = type === 'in' ? targetItem.quantity + quantity : targetItem.quantity - quantity;
    if (!Number.isSafeInteger(newQty) || newQty < 0) {
      logAuditEvent('انبار', 'خطای مقدار موجودی', `موجودی نهایی نامعتبر برای ${targetItem.name}`, itemId, 'failure');
      return false;
    }
    const newStatus = newQty <= 0 ? 'depleted' : newQty <= targetItem.alertThreshold ? 'low' : 'normal';

    setInventory((prev) =>
      prev.map((i) => (i.id === itemId ? { ...i, quantity: newQty, status: newStatus } : i))
    );

    const newTx: InventoryTransaction = {
      id: createRecordId('tx'),
      itemId,
      itemName: targetItem.name,
      type,
      quantity,
      dateJalali: getCurrentJalaliDate(),
      description,
      createdBy: currentUser ? currentUser.fullName : 'مسئول انبار',
    };
    setInventoryTransactions((prev) => [newTx, ...prev]);

    logAuditEvent('انبار', type === 'in' ? 'ورود به انبار' : 'خروج از انبار', `${quantity} ${targetItem.unit} از ${targetItem.name}: ${description}`);
    return true;
  };

  // Configurable Options
  const getOptionsFor = (categoryKey: ConfigurableOption['categoryKey']): ConfigurableOption[] => {
    return configurableOptions.filter((o) => o.categoryKey === categoryKey && o.isActive);
  };

  const normalizeOptionLabel = (value: string) => value.trim().toLocaleLowerCase('fa-IR');

  const addConfigurableOption = (categoryKey: ConfigurableOption['categoryKey'], label: string): boolean => {
    if (!requirePermission('manage_settings', 'تنظیمات', 'افزودن گزینه فهرست')) return false;
    const normalizedLabel = normalizeOptionLabel(label || '');
    if (!normalizedLabel) return false;
    const sameCat = configurableOptions.filter((o) => o.categoryKey === categoryKey);
    if (sameCat.some((o) => normalizeOptionLabel(o.label) === normalizedLabel)) return false;
    const newOpt: ConfigurableOption = {
      id: createRecordId('opt'),
      categoryKey,
      label: label.trim(),
      sortOrder: sameCat.length + 1,
      isActive: true,
    };
    setConfigurableOptions((prev) => [...prev, newOpt]);
    logAuditEvent('تنظیمات', 'افزودن گزینه فهرست', `گزینه "${newOpt.label}" به دسته ${categoryKey}`);
    return true;
  };

  const updateConfigurableOption = (id: string, label: string, isActive: boolean): boolean => {
    if (!requirePermission('manage_settings', 'تنظیمات', 'ویرایش گزینه فهرست')) return false;
    const target = configurableOptions.find((o) => o.id === id);
    if (!target) return false;
    const normalizedLabel = normalizeOptionLabel(label || '');
    if (!normalizedLabel) return false;
    if (configurableOptions.some((o) =>
      o.id !== id && o.categoryKey === target.categoryKey &&
      normalizeOptionLabel(o.label) === normalizedLabel
    )) return false;
    setConfigurableOptions((prev) =>
      prev.map((o) => (o.id === id ? { ...o, label: label.trim(), isActive } : o))
    );
    logAuditEvent('تنظیمات', 'ویرایش گزینه فهرست', `گزینه ${id} تغییر یافت`);
    return true;
  };

  const exportBaseDataPackage = (): string => {
    if (!canExposeClinicData || currentUser?.role !== 'manager') throw new Error('فقط مدیر مطب می‌تواند بسته اطلاعات پایه تهیه کند.');
    return createBaseDataPackage({ insurers, tariffs, options: configurableOptions });
  };

  const importBaseDataPackage = (raw: string, mode: BaseDataImportMode) => {
    if (!canExposeClinicData || currentUser?.role !== 'manager' ||
        !requirePermission('manage_settings', 'بسته اطلاعات پایه', 'واردکردن بسته') ||
        !requirePermission('manage_tariffs', 'بسته اطلاعات پایه', 'واردکردن بیمه و تعرفه')) {
      return { success: false, error: 'فقط مدیر مجاز به واردکردن بسته اطلاعات پایه است.' };
    }
    try {
      const pack = parseBaseDataPackage(raw);
      const result = applyBaseDataPackage({ insurers, tariffs, options: configurableOptions }, pack, mode);
      setInsurers(result.data.insurers);
      setTariffs(result.data.tariffs);
      setConfigurableOptions(result.data.options);
      logAuditEvent('بسته اطلاعات پایه', mode === 'replace' ? 'جایگزینی تعرفه‌ها و گزینه‌ها' : 'ادغام بسته اطلاعات پایه',
        `بیمه‌گر: ${result.summary.insurers}، تعرفه: ${result.summary.tariffs}، گزینه: ${result.summary.options}`);
      return { success: true, summary: result.summary };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'واردکردن بسته اطلاعات پایه ناموفق بود.';
      logAuditEvent('بسته اطلاعات پایه', 'رد واردکردن بسته', message, undefined, 'failure');
      return { success: false, error: message };
    }
  };

  // Feature Flags (Section 13.4 - Technical Supervisor Lock/Unlock)
  const isFeatureLocked = (featureKey: string): boolean => {
    const flag = featureFlags.find((f) => f.key === featureKey);
    return flag ? flag.isLocked : false;
  };

  const toggleFeatureLock = (featureKey: string, reason: string) => {
    if (!requirePermission('manage_features', 'مدیریت قابلیت‌ها', 'تغییر وضعیت قفل قابلیت')) return;
    setFeatureFlags((prev) =>
      prev.map((f) => {
        if (f.key === featureKey && !f.isPermanent) {
          const nextState = !f.isLocked;
          logAuditEvent(
            'مدیریت قابلیت‌ها',
            nextState ? 'قفل قابلیت' : 'آزادسازی قابلیت',
            `قابلیت "${f.name}" ${nextState ? 'قفل' : 'آزاد'} شد. دلیل: ${reason}`,
            f.key
          );
          return {
            ...f,
            isLocked: nextState,
            lastModifiedJalali: getCurrentJalaliDate(),
            modifiedBy: currentUser ? currentUser.fullName : 'مسئول فنی',
          };
        }
        return f;
      })
    );
  };

  // Work Day Management (Section 4.16)
  const closeWorkDay = (): boolean => {
    if (!requirePermission('close_workday', 'بستن روز کاری', 'بستن روز کاری') ||
        !hasPermission(currentUser, 'view_accounting') || !isCurrentWorkDayOpen) {
      logAuditEvent('بستن روز کاری', 'رد بستن روز کاری', 'برای محاسبه و ثبت گزارش مالی روز، مجوز مشاهده حسابداری نیز لازم است.', undefined, 'failure');
      return false;
    }
    const today = getCurrentJalaliDate();
    const now = getCurrentTehranTime();
    const todayKey = toEnglishDigits(today);
    const dailySqlSummary = isPackagedDesktopRuntime() && window.clinicStorage?.getDailyActivitySummarySync
      ? window.clinicStorage.getDailyActivitySummarySync(todayKey)
      : null;
    const todayPayments = dailySqlSummary ? [] : payments.filter((payment) => toEnglishDigits(payment.dateJalali) === todayKey);
    const todayInsuranceReceipts = dailySqlSummary ? [] : insuranceReceipts.filter((receipt) => toEnglishDigits(receipt.dateJalali) === todayKey);
    const todayExpenses = dailySqlSummary ? [] : expenses.filter((expense) => toEnglishDigits(expense.dateJalali) === todayKey);
    const cashCollected = dailySqlSummary?.cashCollected ?? sumSafeIntegerAmounts(todayPayments.map((payment) => payment.cashAmount));
    const posCollected = dailySqlSummary?.posCollected ?? sumSafeIntegerAmounts(todayPayments.map((payment) => payment.cardAmount));
    const paymentRevenue = dailySqlSummary?.paymentRevenue ?? sumSafeIntegerAmounts(todayPayments.map((payment) => payment.netAmount));
    const insuranceCollected = dailySqlSummary?.insuranceCollected ?? sumSafeIntegerAmounts(todayInsuranceReceipts.map((receipt) => receipt.amount));
    const expensesTotal = dailySqlSummary?.expensesTotal ?? sumSafeIntegerAmounts(todayExpenses.map((expense) => expense.amount));
    const grossRevenue = paymentRevenue === null || insuranceCollected === null
      ? null
      : sumSafeIntegerAmounts([paymentRevenue, insuranceCollected]);
    if ([cashCollected, posCollected, paymentRevenue, insuranceCollected, expensesTotal, grossRevenue].some((amount) => amount === null)) {
      logAuditEvent('بستن روز کاری', 'رد بستن روز به علت مغایرت مالی', 'یکی از مجموع‌های صندوق، دریافت بیمه یا هزینه نامعتبر/بیش از محدوده امن است؛ ابتدا سوابق مالی را بررسی کنید.', undefined, 'failure');
      return false;
    }
    const snapshot = {
      appointmentsCount: dailySqlSummary?.appointmentsCount ?? appointments.filter((appointment) => toEnglishDigits(appointment.dateJalali) === todayKey).length,
      treatmentsCount: dailySqlSummary?.treatmentsCount ?? treatments.filter((treatment) => treatment.serviceRole !== 'insurance_claim' && toEnglishDigits(treatment.dateJalali) === todayKey).length,
      grossRevenue: grossRevenue!,
      insuranceCollected: insuranceCollected!,
      cashCollected: cashCollected!,
      posCollected: posCollected!,
      expensesTotal: expensesTotal!,
      inventoryChanges: dailySqlSummary?.inventoryChanges ?? inventoryTransactions.filter((transaction) => toEnglishDigits(transaction.dateJalali) === todayKey).length,
    };

    setWorkDay({
      ...workDay,
      dateJalali: today,
      isOpen: false,
      closedAtJalali: `${today} - ${now}`,
      closedBy: currentUser ? currentUser.fullName : 'کاربر ثبت‌شده',
      snapshot,
    });

    logAuditEvent('بستن روز کاری', 'بستن روز کاری', `روز کاری ${today} بسته شد.`);
    return true;
  };

  const reopenWorkDay = (reason: string): boolean => {
    const safeReason = typeof reason === 'string' ? reason.trim().slice(0, 500) : '';
    if (!requirePermission('reopen_workday', 'بازگشایی روز کاری', 'بازگشایی روز کاری') || !safeReason) {
      logAuditEvent('بستن روز کاری', 'رد بازگشایی روز کاری', 'مجوز مستقل بازگشایی روز کاری و ثبت دلیل لازم است.', undefined, 'failure');
      return false;
    }
    const today = getCurrentJalaliDate();
    setWorkDay((prev) => ({
      ...prev,
      dateJalali: today,
      isOpen: true,
      openedAtJalali: prev.dateJalali === today && prev.openedAtJalali
        ? prev.openedAtJalali
        : `${today} - ${getCurrentTehranTime()}`,
      closedAtJalali: undefined,
      reopenReason: safeReason,
      reopenedBy: currentUser ? currentUser.fullName : 'مدیر کلینیک',
    }));
    logAuditEvent('بستن روز کاری', 'بازگشایی مجدد روز کاری', 'روز کاری با ثبت دلیل بازگشایی شد.');
    return true;
  };

  // Backup & Restore
  const exportBackup = async (password: string): Promise<string> => {
    if (!canExposeClinicData || !canManageClinicBackup(currentUser)) {
      logAuditEvent('پشتیبان‌گیری', 'رد تهیه نسخه پشتیبان', 'تهیه نسخه پشتیبان فقط برای مدیر مطب مجاز است.', undefined, 'failure');
      throw new Error('تهیه نسخه پشتیبان فقط برای مدیر مطب مجاز است.');
    }
    const backupData = {
      schemaVersion: 2,
      application: 'saadat-clinic-desktop',
      exportedAt: new Date().toISOString(),
      data: {
        currencyUnit: 'IRR',
        clinicIdentity, users, patients, appointments, treatments, payments,
        installmentPlans, insurers, tariffs, claims, insuranceReceipts, expenses, staffList, shifts, doctorCommissionPayments, doctorPayrollPayments,
        inventory, inventoryTransactions, configurableOptions, featureFlags, auditLogs, workDay,
      },
    };
    const backupJson = JSON.stringify(backupData);
    const encryptedBackup = isPackagedDesktopRuntime() && window.clinicStorage?.createBackup
      ? await window.clinicStorage.createBackup({ backupJson, password })
      : await encryptClinicBackup(backupJson, password);
    logAuditEvent('پشتیبان‌گیری', 'تهیه فایل بکاپ رمزنگاری‌شده', 'نسخه پشتیبان قابل انتقال با رمز اختصاصی تولید شد');
    return encryptedBackup;
  };

  const restoreBackup = async (backupJson: string, password?: string, manager?: { username: string; password: string }): Promise<boolean> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.restoreBackup) {
      const recoveryMode = hasStorageReadFailure || hasStorageWriteFailure || Boolean(storageWarning) || authBootstrapStatus === 'recovery';
      const managerAuthorized = Boolean(currentUser && canManageClinicBackup(currentUser));
      if ((!recoveryMode && (!canExposeClinicData || !managerAuthorized)) ||
          (currentUser !== null && !managerAuthorized) ||
          (currentUser === null && !recoveryMode)) return false;
      try {
        await window.clinicStorage.restoreBackup({ backupJson, password, manager: manager || null });
        return true;
      } catch (error) {
        console.error('Main-process backup recovery failed:', error);
        throw new Error(error instanceof Error ? error.message : 'بازیابی نسخه پشتیبان ناموفق بود.');
      }
    }
    const recoveryMode = hasStorageReadFailure || hasStorageWriteFailure || Boolean(storageWarning) || authBootstrapStatus === 'recovery';
    const managerAuthorized = Boolean(currentUser && canManageClinicBackup(currentUser));
    if ((!recoveryMode && (!canExposeClinicData || !managerAuthorized)) ||
        (currentUser !== null && !managerAuthorized) ||
        (currentUser === null && !recoveryMode)) {
      logAuditEvent('پشتیبان‌گیری', 'رد بازیابی نسخه پشتیبان', 'بازیابی نسخه پشتیبان فقط برای مدیر مطب مجاز است.', undefined, 'failure');
      return false;
    }
    const decryptedBackup = await decryptClinicBackup(backupJson, password);
    const data = decryptedBackup ? parseClinicBackup(decryptedBackup) : null;
    if (!data) {
      logAuditEvent('پشتیبان‌گیری', 'خطای بازیابی بکاپ', 'رمز نادرست یا ساختار فایل پشتیبان نامعتبر بود', undefined, 'failure');
      return false;
    }
    if (data.currencyUnit !== 'IRR') {
      logAuditEvent('پشتیبان‌گیری', 'رد بازیابی بکاپ با واحد پول نامشخص', 'این نسخه غیر دسکتاپ قادر به مهاجرت امن بکاپ قدیمی نیست؛ فایل را در نسخه دسکتاپ دارای مهاجرت ریالی بازیابی کنید.', undefined, 'failure');
      throw new Error('این بکاپ قدیمی هنوز واحد پول مشخصی ندارد؛ برای مهاجرت ایمن آن را در نسخه دسکتاپ بازیابی کنید.');
    }

    const restoredIdentity = data.clinicIdentity ?? data.identity ?? INITIAL_CLINIC_IDENTITY;
    const restoredUsers = ((data.users ?? []) as User[]).map((user) => {
      const passwordHash = user.passwordHash || LEGACY_INITIAL_PASSWORD_HASH;
      return {
        ...user,
        passwordHash,
        mustChangePassword: user.mustChangePassword ?? passwordHash === LEGACY_INITIAL_PASSWORD_HASH,
      };
    });
    const restoredPatients = data.patients as Patient[];
    const restoredAppointments = data.appointments as Appointment[];
    const restoredTreatments = data.treatments as TreatmentRecord[];
    const restoredPayments = data.payments as PaymentRecord[];
    const restoredPlans = data.installmentPlans as InstallmentPlan[];
    const restoredInsurers = data.insurers as InsuranceCompany[];
    const restoredTariffs = data.tariffs as TariffItem[];
    const restoredClaims = data.claims as InsuranceClaim[];
    const restoredInsuranceReceipts = (data.insuranceReceipts ?? []) as InsuranceReceiptRecord[];
    const restoredExpenses = data.expenses as ExpenseRecord[];
    const restoredStaff = data.staffList as Staff[];
    const restoredShifts = data.shifts as StaffShift[];
    const restoredDoctorCommissionPayments = (data.doctorCommissionPayments ?? []) as DoctorCommissionPayment[];
    const restoredDoctorPayrollPayments = (data.doctorPayrollPayments ?? []) as DoctorPayrollPayment[];
    const restoredInventory = data.inventory as InventoryItem[];
    const restoredInventoryTransactions = data.inventoryTransactions as InventoryTransaction[];
    const restoredOptions = data.configurableOptions as ConfigurableOption[];
    const restoredFeatures = data.featureFlags as FeatureFlag[];
    const restoredAudit = data.auditLogs as AuditLog[];
    const restoredWorkDay = data.workDay as WorkDay;

    const restoredSnapshot: Record<string, unknown> = {
      users: restoredUsers, identity: restoredIdentity, patients: restoredPatients,
      appointments: restoredAppointments, treatments: restoredTreatments, payments: restoredPayments,
      installment_plans: restoredPlans, insurers: restoredInsurers, tariffs: restoredTariffs,
      claims: restoredClaims, insurance_receipts: restoredInsuranceReceipts, expenses: restoredExpenses,
      staff: restoredStaff, shifts: restoredShifts, doctor_commission_payments: restoredDoctorCommissionPayments,
      doctor_payroll_payments: restoredDoctorPayrollPayments,
      inventory: restoredInventory, inventory_tx: restoredInventoryTransactions,
      options: restoredOptions, features: restoredFeatures, audit: restoredAudit, workday: restoredWorkDay,
    };

    try {
      if (window.clinicStorage) {
        await window.clinicStorage.replaceAll(restoredSnapshot);
        if (isPackagedDesktopRuntime()) {
          for (const key of LEGACY_STORAGE_KEYS) localStorage.removeItem(`saadat_${key}`);
        }
      } else if (isPackagedDesktopRuntime()) {
        throw new Error('پل بازیابی امن دسکتاپ در دسترس نیست.');
      } else {
        for (const [key, value] of Object.entries(restoredSnapshot)) localStorage.setItem(`saadat_${key}`, JSON.stringify(value));
      }
    } catch (error) {
      console.error('Unable to persist restored clinic backup:', error);
      hasStorageWriteFailure = true;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('clinic-storage-error', { detail: 'all' }));
      }
      return false;
    }

    // The full snapshot is already durable. Drop previous renderer diffs so bounded caches
    // are not replayed as duplicate append-only transactions after restore.
    lastPersistedSnapshot.current = null;
    pendingInventoryTransactionChangesRef.current = [];
    pendingInventorySnapshotRef.current = null;
    // Update in-memory state only after the complete restored snapshot is durable.
    hasStorageReadFailure = false;
    hasStorageWriteFailure = false;
    initialStorageReadError = null;
    setStorageWarning(null);
    setClinicIdentity(restoredIdentity as ClinicIdentity);
    setUsers(restoredUsers);
    setPatients(restoredPatients);
    setAppointments(restoredAppointments);
    const restoredTreatmentCache = isPackagedDesktopRuntime() ? restoredTreatments.slice(0, 10) : restoredTreatments;
    const restoredPaymentCache = isPackagedDesktopRuntime() ? restoredPayments.slice(0, 10) : restoredPayments;
    activityCacheRef.current = { treatments: restoredTreatmentCache, payments: restoredPaymentCache };
    pendingActivityChangesRef.current = emptyActivityChanges();
    setTreatments(restoredTreatmentCache);
    setPayments(restoredPaymentCache);
    setInstallmentPlans(restoredPlans);
    setInsurers(restoredInsurers);
    setTariffs(restoredTariffs);
    setClaims(restoredClaims);
    setInsuranceReceipts(restoredInsuranceReceipts);
    setExpenses(restoredExpenses);
    setStaffList(restoredStaff);
    setShifts(restoredShifts);
    setDoctorCommissionPayments(restoredDoctorCommissionPayments);
    setDoctorPayrollPayments(restoredDoctorPayrollPayments);
    setInventory(restoredInventory);
    setInventoryTransactions(restoredInventoryTransactions);
    setConfigurableOptions(restoredOptions);
    setFeatureFlags(restoredFeatures);
    setAuditLogs(restoredAudit);
    setWorkDay(restoredWorkDay);
    logAuditEvent('پشتیبان‌گیری', 'بازیابی نسخه پشتیبان', 'اطلاعات از نسخه پشتیبان معتبر بازیابی شد.');
    setActivePatient(null);
    setActiveModule('dashboard');
    setCurrentUser(null);
    return true;
  };

  const persistedCurrentUser = currentUser ? users.find((user) => user.id === currentUser.id) : null;
  const clientCurrentUser = useMemo(
    () => currentUser
      ? sanitizeUserForClient({
          ...currentUser,
          toothNumberDisplay: persistedCurrentUser?.toothNumberDisplay || currentUser.toothNumberDisplay || 'fdi',
        })
      : null,
    [currentUser, persistedCurrentUser?.toothNumberDisplay],
  );
  const canViewUserDirectory = currentUser?.role === 'manager' || hasPermission(currentUser, 'view_users');
  const canInspectUserPermissions = currentUser?.role === 'manager' || hasPermission(currentUser, 'view_permissions');
  const clientUsers = useMemo(
    () => canExposeClinicData && canViewUserDirectory
      ? users.map((user) => sanitizeUserForClient(user, canInspectUserPermissions))
      : [],
    [canExposeClinicData, canViewUserDirectory, canInspectUserPermissions, users],
  );
  const canViewPatientDirectory = hasPermission(currentUser, 'access_patients_page') &&
    hasPermission(currentUser, 'view_patients') &&
    hasPermission(currentUser, 'view_patient_list');
  const clientPatients = useMemo(
    () => exposeRecordsToClient(
      canExposeClinicData && canViewPatientDirectory,
      canViewPatientDirectory ? patients.map(projectPatientDirectoryRow) : [],
    ),
    [canExposeClinicData, canViewPatientDirectory, patients],
  );
  const canOpenPatientRecord = canExposeClinicData &&
    hasPermission(currentUser, 'access_patients_page') &&
    hasPermission(currentUser, 'view_patients') &&
    hasPermission(currentUser, 'open_patient_record');
  const hasActivePatientRecord = Boolean(canOpenPatientRecord && activePatient);
  const clientActivePatient = useMemo(
    () => canOpenPatientRecord && activePatient ? projectPatient(activePatient) : null,
    [canOpenPatientRecord, activePatient],
  );
  const canViewAppointments = hasPermission(currentUser, 'view_appointments');
  const canOperateAppointments = (['edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments'] as const)
    .some(permission => hasPermission(currentUser, permission));
  const canCreateAppointments = hasPermission(currentUser, 'create_appointments');
  const canViewTreatments = hasPermission(currentUser, 'view_treatments');
  const canOperateTreatments = hasPermission(currentUser, 'edit_treatments') ||
    hasPermission(currentUser, 'delete_treatments') ||
    (hasPermission(currentUser, 'edit_treatment_financials') && hasPermission(currentUser, 'view_financial_balance'));
  const canViewPayments = hasPermission(currentUser, 'view_payments');
  const canViewPayrollPaymentDeductions = (['view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll', 'settle_doctors'] as const)
    .some(permission => hasPermission(currentUser, permission));
  const currentJalaliDate = getCurrentJalaliDate();
  const clientPaymentRows = useMemo(
    () => projectPaymentRecordsForPermission(currentUser, payments, currentJalaliDate),
    [currentUser, payments, currentJalaliDate],
  );

  // Keep the larger permission-filtered collections stable during unrelated state
  // updates. Dependencies include every input that can change visibility or masking.
  const clientAppointments = useMemo(
    () => exposeRecordsToClient(
      canExposeClinicData &&
        (canViewAppointments || canOperateAppointments || canCreateAppointments) &&
        (hasPermission(currentUser, 'access_appointments_page') || hasActivePatientRecord),
      projectAppointmentsForPermission(
        currentUser,
        appointments.filter((appointment) =>
          !appointment.isDeleted && (
            hasPermission(currentUser, 'access_appointments_page') ||
            (hasActivePatientRecord && appointment.fileNumber === activePatient?.fileNumber)
          )
        ),
      ),
    ),
    [
      canExposeClinicData, canViewAppointments, canOperateAppointments, canCreateAppointments,
      currentUser, appointments, hasActivePatientRecord, activePatient?.fileNumber,
    ],
  );

  const clientTreatments = useMemo(
    () => exposeRecordsToClient(
      canExposeClinicData &&
        (canViewTreatments || canOperateTreatments) &&
        (hasPermission(currentUser, 'access_treatments_page') || hasActivePatientRecord),
      treatments.filter((record) =>
        (!record.isHiddenFromReception || canViewHiddenTreatments(currentUser)) && (
          hasPermission(currentUser, 'access_treatments_page') ||
          (hasActivePatientRecord && record.fileNumber === activePatient?.fileNumber)
        )
      ).map((record) => canViewTreatments ? redactTreatmentForPermission(currentUser, record) : record),
    ),
    [
      canExposeClinicData, canViewTreatments, canOperateTreatments, currentUser, treatments,
      hasActivePatientRecord, activePatient?.fileNumber,
    ],
  );

  const clientPayments = useMemo(
    () => exposeRecordsToClient(
      canExposeClinicData && (
        hasPermission(currentUser, 'access_payments_page') ||
        (canViewPayments && hasActivePatientRecord) ||
        (canViewPayrollPaymentDeductions && !canViewPayments)
      ),
      clientPaymentRows.filter((payment) =>
        hasPermission(currentUser, 'access_payments_page') ||
        (canViewPayrollPaymentDeductions && !canViewPayments) ||
        (hasActivePatientRecord && payment.fileNumber === activePatient?.fileNumber)
      ),
    ),
    [
      canExposeClinicData, currentUser, canViewPayments, canViewPayrollPaymentDeductions,
      hasActivePatientRecord, activePatient?.fileNumber, clientPaymentRows,
    ],
  );

  const getLatestTreatments = useCallback(async (): Promise<TreatmentRecord[]> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getLatestTreatments) {
      const serialized = await window.clinicStorage.getLatestTreatments();
      return parseStoredValue<TreatmentRecord[]>(serialized, [], 'latest_treatments');
    }
    const cachedTreatments = recentActivityCacheRef.current.treatments;
    const canViewAll = hasPermission(currentUser, 'view_treatments') && hasPermission(currentUser, 'view_all_treatments');
    return (canViewAll
      ? cachedTreatments
      : filterClinicActivityForUser(currentUser, cachedTreatments, 'view_all_treatments', getCurrentJalaliDate()))
      .filter(record => (!record.isHiddenFromReception || canViewHiddenTreatments(currentUser)) &&
        (!record.isInsuranceOnly || hasPermission(currentUser, 'view_insurance_only_treatments')) &&
        record.serviceRole !== 'insurance_claim')
      .map(record => canViewTreatments ? redactTreatmentForPermission(currentUser, record) : record)
      .slice(0, 10);
  }, [currentUser]);


  const getPaymentSummary = useCallback(async (): Promise<{ recordCount: number; netRevenue: number }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPaymentSummary) {
      return window.clinicStorage.getPaymentSummary();
    }
    return {
      recordCount: payments.length,
      netRevenue: payments.reduce((sum, payment) => sum + payment.netAmount, 0),
    };
  }, [payments]);

  const getEmployeeDiscountTotals = useCallback(async (
    request: { monthStart: string; monthEnd: string },
  ): Promise<Array<{ employeeId: string; month: string; recordCount: number; discountTotal: number; salaryDeductionTotal: number }>> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getEmployeeDiscountTotals) {
      return window.clinicStorage.getEmployeeDiscountTotals(request);
    }
    const start = normalizeJalaliDateKey(request.monthStart);
    const end = normalizeJalaliDateKey(request.monthEnd);
    const grouped = new Map<string, { employeeId: string; month: string; recordCount: number; discountTotal: number; salaryDeductionTotal: number }>();
    for (const payment of payments) {
      const date = normalizeJalaliDateKey(payment.dateJalali);
      if (payment.discountCategory !== 'employee' || !payment.discountEmployeeId || date < start || date > end) continue;
      const month = toEnglishDigits(payment.dateJalali).replace(/-/g, '/').slice(0, 7);
      const groupKey = payment.discountEmployeeId + ':' + month;
      const current = grouped.get(groupKey) || {
        employeeId: payment.discountEmployeeId, month, recordCount: 0, discountTotal: 0, salaryDeductionTotal: 0,
      };
      current.recordCount += 1;
      current.discountTotal += payment.discount;
      if (payment.discountDeductFromSalary) current.salaryDeductionTotal += payment.discount;
      if (![current.recordCount, current.discountTotal, current.salaryDeductionTotal].every(Number.isSafeInteger)) {
        throw new Error('مجموع کسورات حقوق کارکنان از محدوده عددی امن خارج شده است.');
      }
      grouped.set(groupKey, current);
    }
    return [...grouped.values()].sort((left, right) =>
      left.employeeId.localeCompare(right.employeeId) || left.month.localeCompare(right.month)
    );
  }, [payments]);

  const getDoctorReportSummary = useCallback(async (
    request: { doctorId: string; dateStart: string; dateEnd: string },
  ): Promise<{
    recordCount: number; grossTotal: number; discountTotal: number; insuranceShareTotal: number;
    patientShareTotal: number; commissionBase: number; doctorPaymentDiscount: number;
  }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getDoctorReportSummary) {
      return window.clinicStorage.getDoctorReportSummary(request);
    }
    const start = normalizeJalaliDateKey(request.dateStart);
    const end = normalizeJalaliDateKey(request.dateEnd);
    const visible = treatments.filter(treatment =>
      treatment.doctorId === request.doctorId &&
      treatment.serviceRole !== 'insurance_claim' &&
      normalizeJalaliDateKey(treatment.dateJalali) >= start &&
      normalizeJalaliDateKey(treatment.dateJalali) <= end &&
      (!treatment.isHiddenFromReception || canManageHiddenTreatments(currentUser)) &&
      (!treatment.isInsuranceOnly || hasPermission(currentUser, 'view_insurance_only_treatments'))
    );
    const safeSum = (values: number[]) => {
      let total = 0;
      for (const value of values) {
        if (!Number.isSafeInteger(value) || value < 0) return 0;
        total += value;
        if (!Number.isSafeInteger(total)) return 0;
      }
      return total;
    };
    return {
      recordCount: visible.length,
      grossTotal: safeSum(visible.map(row => row.grossAmount)),
      discountTotal: safeSum(visible.map(row => row.discount)),
      insuranceShareTotal: safeSum(visible.map(row => row.insuranceShare)),
      patientShareTotal: safeSum(visible.map(row => row.netPayable)),
      commissionBase: safeSum(visible.map(row => row.isInsuranceOnly ? 0 : row.isFullDiscount ? row.grossAmount : Math.max(0, row.patientShare - row.discount))),
      doctorPaymentDiscount: payments.filter(payment =>
        payment.discountDoctorId === request.doctorId &&
        (payment.discountCategory === 'doctor' || !payment.discountCategory) &&
        normalizeJalaliDateKey(payment.dateJalali) >= start &&
        normalizeJalaliDateKey(payment.dateJalali) <= end
      ).reduce((sum, payment) => sum + payment.discount, 0),
    };
  }, [treatments, payments, currentUser]);

  const getDoctorPayrollMonthlyTotals = useCallback(async (
    doctorId: string,
    request: { dateStart: string; dateEnd: string },
  ): Promise<Array<{
    month: string;
    freeBase: number; freeDiscount: number;
    franchiseBase: number; franchiseDiscount: number;
    insuranceServiceBase: number; insuranceServiceDiscount: number;
    insuranceReceiptBase: number; insuranceWriteOff: number;
  }>> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getDoctorPayrollMonthlyTotals) {
      return window.clinicStorage.getDoctorPayrollMonthlyTotals({ doctorId, ...request });
    }
    const start = normalizeJalaliDateKey(request.dateStart);
    const end = normalizeJalaliDateKey(request.dateEnd);
    const visible = treatments.filter(treatment =>
      treatment.doctorId === doctorId &&
      treatment.serviceRole !== 'insurance_claim' &&
      normalizeJalaliDateKey(treatment.dateJalali) >= start &&
      normalizeJalaliDateKey(treatment.dateJalali) <= end &&
      (!treatment.isHiddenFromReception || canManageHiddenTreatments(currentUser)) &&
      (!treatment.isInsuranceOnly || hasPermission(currentUser, 'view_insurance_only_treatments'))
    );
    const grouped = new Map<string, {
      month: string; freeBase: number; freeDiscount: number; franchiseBase: number; franchiseDiscount: number;
      insuranceServiceBase: number; insuranceServiceDiscount: number; insuranceReceiptBase: number; insuranceWriteOff: number;
    }>();
    const groupFor = (date: string) => {
      const month = toEnglishDigits(date).replace(/-/g, '/').slice(0, 7);
      if (!grouped.has(month)) grouped.set(month, {
        month, freeBase: 0, freeDiscount: 0, franchiseBase: 0, franchiseDiscount: 0,
        insuranceServiceBase: 0, insuranceServiceDiscount: 0, insuranceReceiptBase: 0, insuranceWriteOff: 0,
      });
      return grouped.get(month)!;
    };
    for (const treatment of visible) {
      const bucket = groupFor(treatment.dateJalali);
      if (!treatment.insurerId && !treatment.franchiseAmount && !treatment.insuranceShare) {
        bucket.freeBase += treatment.grossAmount || treatment.patientShare || 0;
        bucket.freeDiscount += treatment.discount || 0;
      }
      if ((treatment.franchiseAmount || 0) > 0) {
        bucket.franchiseBase += treatment.franchiseAmount || 0;
        bucket.franchiseDiscount += treatment.discount || 0;
      }
      if ((treatment.insuranceShare || 0) > 0) {
        bucket.insuranceServiceBase += treatment.insuranceShare || 0;
        bucket.insuranceServiceDiscount += treatment.discount || 0;
      }
    }
    for (const receipt of insuranceReceipts.filter(item =>
      item.doctorId === doctorId &&
      normalizeJalaliDateKey(item.dateJalali) >= start &&
      normalizeJalaliDateKey(item.dateJalali) <= end
    )) {
      groupFor(receipt.dateJalali).insuranceReceiptBase += receipt.amount;
    }
    for (const claim of claims.filter(item => item.managerDecision === 'discount' && item.rejectedAmount > 0)) {
      const linked = visible.find(treatment => treatment.id === claim.treatmentId);
      const date = claim.decisionDateJalali || linked?.dateJalali;
      if (linked && date && normalizeJalaliDateKey(date) >= start && normalizeJalaliDateKey(date) <= end) {
        groupFor(date).insuranceWriteOff += claim.rejectedAmount;
      }
    }
    const result = [...grouped.values()].sort((a, b) => a.month.localeCompare(b.month));
    if (result.some(row => Object.values(row).some(value =>
      typeof value === 'number' && (!Number.isSafeInteger(value) || value < 0)
    ))) throw new Error('مجموع ماهانه کارانه از محدوده عددی امن خارج شده است.');
    return result;
  }, [currentUser, treatments, insuranceReceipts, claims]);

  const queryReportDebtors = useCallback(async (
    request: { limit?: number; offset?: number } = {},
  ): Promise<{ records: Patient[]; total: number; balanceTotal: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryReportDebtors) {
      const page = await window.clinicStorage.queryReportDebtors(request);
      const records = parseStoredValue<Patient[]>(page.value, [], 'report_debtors_page')
        .map(projectPatientDirectoryRow);
      return {
        records,
        total: page.total,
        balanceTotal: page.balanceTotal,
        hasMore: page.hasMore,
      };
    }
    const eligible = patients.filter(patient => patient.balance > 0);
    const balanceTotal = eligible.reduce((sum, patient) => sum + patient.balance, 0);
    if (!Number.isSafeInteger(balanceTotal)) throw new Error('مجموع بدهی بیماران از محدوده عددی امن خارج شده است.');
    const offset = Math.max(0, request.offset ?? 0);
    const limit = Math.min(200, Math.max(1, request.limit ?? 100));
    const records = eligible.slice(offset, offset + limit).map(projectPatientDirectoryRow);
    return { records, total: eligible.length, balanceTotal, hasMore: offset + records.length < eligible.length };
  }, [patients]);

  const queryPatientReferralsByInsurer = useCallback(async (
    request: { insurerId: string; limit?: number; offset?: number },
  ): Promise<{
    records: Array<{ patient: Pick<Patient, 'id' | 'fileNumber' | 'firstName' | 'lastName'>; letter: PatientReferralLetter }>;
    total: number;
    hasMore: boolean;
  }> => {
    if (!request.insurerId || typeof request.insurerId !== 'string') {
      throw new Error('بیمه‌گر برای دریافت معرفی‌نامه‌ها معتبر نیست.');
    }
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryPatientReferralsByInsurer) {
      const page = await window.clinicStorage.queryPatientReferralsByInsurer(request);
      const records = parseStoredValue<Array<{
        patient: Pick<Patient, 'id' | 'fileNumber' | 'firstName' | 'lastName'>;
        letter: PatientReferralLetter;
      }>>(page.value, [], 'insurance_referral_page');
      return { records, total: page.total, hasMore: page.hasMore };
    }
    const matched = patients.filter(patient => patient.isActive).flatMap(patient =>
      (patient.referralLetters || [])
        .filter(letter => letter.insurerId === request.insurerId)
        .map(letter => ({
          patient: {
            id: patient.id,
            fileNumber: patient.fileNumber,
            firstName: patient.firstName,
            lastName: patient.lastName,
          },
          letter,
        }))
    );
    const offset = Math.max(0, request.offset ?? 0);
    const limit = Math.min(100, Math.max(1, request.limit ?? 100));
    const records = matched.slice(offset, offset + limit);
    return { records, total: matched.length, hasMore: offset + records.length < matched.length };
  }, [patients]);

  const queryReportAppointments = useCallback(async (
    request: { dateStart: string; dateEnd: string; limit?: number; offset?: number },
  ): Promise<{ records: Appointment[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryReportAppointments) {
      const page = await window.clinicStorage.queryReportAppointments(request);
      return { records: parseStoredValue<Appointment[]>(page.value, [], 'report_appointments'), total: page.total, hasMore: page.hasMore };
    }
    const selected = appointments.filter(record => record.isDeleted !== true &&
      normalizeJalaliDateKey(record.dateJalali) >= normalizeJalaliDateKey(request.dateStart) &&
      normalizeJalaliDateKey(record.dateJalali) <= normalizeJalaliDateKey(request.dateEnd));
    const offset = request.offset ?? 0, limit = Math.min(200, Math.max(1, request.limit ?? 100));
    return { records: selected.slice(offset, offset + limit), total: selected.length, hasMore: offset + limit < selected.length };
  }, [appointments]);

  const queryReportExpenses = useCallback(async (
    request: { dateStart: string; dateEnd: string; limit?: number; offset?: number },
  ): Promise<{ records: ExpenseRecord[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryReportExpenses) {
      const page = await window.clinicStorage.queryReportExpenses(request);
      return { records: parseStoredValue<ExpenseRecord[]>(page.value, [], 'report_expenses'), total: page.total, hasMore: page.hasMore };
    }
    const canRead = hasPermission(currentUser, 'view_accounting') || hasPermission(currentUser, 'view_expenses') || hasPermission(currentUser, 'manage_expenses');
    if (!canRead) return { records: [], total: 0, hasMore: false };
    const selected = expenses.filter(record =>
      normalizeJalaliDateKey(record.dateJalali) >= normalizeJalaliDateKey(request.dateStart) &&
      normalizeJalaliDateKey(record.dateJalali) <= normalizeJalaliDateKey(request.dateEnd));
    const offset = request.offset ?? 0, limit = Math.min(200, Math.max(1, request.limit ?? 100));
    return { records: selected.slice(offset, offset + limit), total: selected.length, hasMore: offset + limit < selected.length };
  }, [expenses, currentUser]);

  const queryExpenses = useCallback(async (
    request: { dateStart?: string; dateEnd?: string; category?: string; limit?: number; offset?: number; sort?: 'asc' | 'desc' } = {},
  ): Promise<{ records: ExpenseRecord[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryExpenses) {
      const page = await window.clinicStorage.queryExpenses(request);
      return {
        records: parseStoredValue<ExpenseRecord[]>(page.value, [], 'expenses_page'),
        total: page.total,
        hasMore: page.hasMore,
      };
    }
    const canReadExpenses = hasPermission(currentUser, 'view_accounting') ||
      hasPermission(currentUser, 'view_expenses') || hasPermission(currentUser, 'manage_expenses') ||
      hasPermission(currentUser, 'edit_expenses') || hasPermission(currentUser, 'delete_expenses') ||
      hasPermission(currentUser, 'approve_expenses');
    if (!canReadExpenses) return { records: [], total: 0, hasMore: false };
    let selected = expenses;
    if (request.dateStart !== undefined || request.dateEnd !== undefined) {
      if (!request.dateStart || !request.dateEnd) throw new Error('برای فیلتر تاریخ هزینه باید هر دو تاریخ مشخص باشند.');
      selected = selected.filter(expense =>
        normalizeJalaliDateKey(expense.dateJalali) >= normalizeJalaliDateKey(request.dateStart!) &&
        normalizeJalaliDateKey(expense.dateJalali) <= normalizeJalaliDateKey(request.dateEnd!));
    }
    if (request.category) selected = selected.filter(expense => expense.category === request.category);
    selected = [...selected].sort((left, right) => {
      const order = normalizeJalaliDateKey(left.dateJalali).localeCompare(normalizeJalaliDateKey(right.dateJalali));
      return request.sort === 'asc' ? order : -order;
    });
    const offset = Math.max(0, request.offset ?? 0);
    const limit = Math.min(200, Math.max(1, request.limit ?? 100));
    const records = selected.slice(offset, offset + limit);
    return { records, total: selected.length, hasMore: offset + records.length < selected.length };
  }, [expenses, currentUser]);

  const getExpenseAccountingSummary = useCallback(async (): Promise<{ recordCount: number; totalAmount: number }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getExpenseAccountingSummary) {
      return window.clinicStorage.getExpenseAccountingSummary();
    }
    const canReadExpenses = hasPermission(currentUser, 'view_accounting') ||
      hasPermission(currentUser, 'view_expenses') || hasPermission(currentUser, 'manage_expenses') ||
      hasPermission(currentUser, 'edit_expenses') || hasPermission(currentUser, 'delete_expenses') ||
      hasPermission(currentUser, 'approve_expenses');
    if (!canReadExpenses) return { recordCount: 0, totalAmount: 0 };
    let totalAmount = 0;
    for (const expense of expenses) {
      if (!Number.isSafeInteger(expense.amount) || expense.amount < 0) {
        throw new Error('مبلغ هزینه برای خلاصه حسابداری معتبر نیست.');
      }
      totalAmount += expense.amount;
      if (!Number.isSafeInteger(totalAmount)) throw new Error('مجموع هزینه‌ها از محدوده عددی امن خارج شده است.');
    }
    return { recordCount: expenses.length, totalAmount };
  }, [expenses, currentUser]);

  const queryAuditLogs = useCallback(async (
    request: { limit?: number; cursor?: number | null } = {},
  ): Promise<{ records: AuditLog[]; total: number; nextCursor: number | null; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryAuditLogs) {
      const page = await window.clinicStorage.queryAuditLogs(request);
      return { records: parseStoredValue<AuditLog[]>(page.value, [], 'audit_logs_page'),
        total: page.total, nextCursor: page.nextCursor, hasMore: page.hasMore };
    }
    if (!currentUser || !(hasPermission(currentUser, 'view_audit') || hasPermission(currentUser, 'export_audit'))) {
      return { records: [], total: 0, nextCursor: null, hasMore: false };
    }
    const source = auditLogsRef.current;
    const limit = Math.min(200, Math.max(1, request.limit ?? 100));
    const offset = request.cursor ?? 0;
    const records = source.slice(offset, offset + limit);
    const hasMore = offset + records.length < source.length;
    return { records, total: source.length, nextCursor: hasMore ? offset + records.length : null, hasMore };
  }, [currentUser]);

  const queryInsuranceReceipts = useCallback(async (
    request: { dateStart?: string; dateEnd?: string; claimId?: string; insurerId?: string; limit?: number; offset?: number; sort?: 'asc' | 'desc' } = {},
  ): Promise<{ records: InsuranceReceiptRecord[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryInsuranceReceipts) {
      const page = await window.clinicStorage.queryInsuranceReceipts(request);
      return {
        records: parseStoredValue<InsuranceReceiptRecord[]>(page.value, [], 'insurance_receipts_page'),
        total: page.total,
        hasMore: page.hasMore,
      };
    }
    if (!canViewInsuranceReceipts(currentUser)) return { records: [], total: 0, hasMore: false };
    let selected = insuranceReceipts;
    if (request.claimId) selected = selected.filter(receipt => receipt.claimId === request.claimId);
    if (request.insurerId) selected = selected.filter(receipt => receipt.insurerId === request.insurerId);
    if (request.dateStart && request.dateEnd) {
      selected = selected.filter(receipt =>
        normalizeJalaliDateKey(receipt.dateJalali) >= normalizeJalaliDateKey(request.dateStart!) &&
        normalizeJalaliDateKey(receipt.dateJalali) <= normalizeJalaliDateKey(request.dateEnd!));
    }
    selected = [...selected].sort((left, right) => {
      const order = normalizeJalaliDateKey(left.dateJalali).localeCompare(normalizeJalaliDateKey(right.dateJalali));
      return request.sort === 'desc' ? -order : order;
    });
    const offset = Math.max(0, request.offset ?? 0);
    const limit = Math.min(200, Math.max(1, request.limit ?? 100));
    const records = selected.slice(offset, offset + limit);
    return { records, total: selected.length, hasMore: offset + records.length < selected.length };
  }, [insuranceReceipts, currentUser]);

  const getInsuranceClaimAccountingSummary = useCallback(async (): Promise<{
    totalReceived: number;
    totalOutstanding: number;
    activeOutstanding: number;
    closedOutstanding: number;
    receiptTotalsByClaim: Array<{ claimId: string; received: number }>;
  }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getInsuranceClaimAccountingSummary) {
      return window.clinicStorage.getInsuranceClaimAccountingSummary();
    }
    const receiptTotalsByClaim = new Map<string, number>();
    for (const receipt of insuranceReceipts) {
      const total = (receiptTotalsByClaim.get(receipt.claimId) || 0) + receipt.amount;
      if (!Number.isSafeInteger(total) || total < 0) throw new Error('مجموع وصول بیمه از محدوده عددی امن خارج شده است.');
      receiptTotalsByClaim.set(receipt.claimId, total);
    }
    const totalReceived = sumSafeIntegerAmounts(insuranceReceipts.map(receipt => receipt.amount));
    if (totalReceived === null) throw new Error('مجموع وصول بیمه از محدوده عددی امن خارج شده است.');
    let totalOutstanding = 0, activeOutstanding = 0, closedOutstanding = 0;
    for (const claim of claims) {
      const outstanding = getClaimInsuranceOutstanding(claim, insuranceReceipts);
      totalOutstanding += outstanding;
      if (claim.isClosed) closedOutstanding += outstanding;
      else activeOutstanding += outstanding;
    }
    if (![totalOutstanding, activeOutstanding, closedOutstanding].every(Number.isSafeInteger)) {
      throw new Error('مجموع مطالبات بیمه از محدوده عددی امن خارج شده است.');
    }
    return {
      totalReceived, totalOutstanding, activeOutstanding, closedOutstanding,
      receiptTotalsByClaim: [...receiptTotalsByClaim].map(([claimId, received]) => ({ claimId, received })),
    };
  }, [claims, insuranceReceipts]);

  const getInsuranceReceiptTotalByClaim = useCallback((claimId: string): number | null => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getInsuranceReceiptTotalByClaimSync) {
      try { return window.clinicStorage.getInsuranceReceiptTotalByClaimSync(claimId); }
      catch (error) {
        console.error('Could not read claim receipt total from SQLite:', error);
        return null;
      }
    }
    return sumSafeIntegerAmounts(insuranceReceipts.filter(receipt => receipt.claimId === claimId).map(receipt => receipt.amount));
  }, [insuranceReceipts]);

  const queryReportInsuranceReceipts = useCallback(async (
    request: { dateStart: string; dateEnd: string; limit?: number; offset?: number },
  ): Promise<{ records: InsuranceReceiptRecord[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryReportInsuranceReceipts) {
      const page = await window.clinicStorage.queryReportInsuranceReceipts(request);
      return { records: parseStoredValue<InsuranceReceiptRecord[]>(page.value, [], 'report_insurance_receipts'), total: page.total, hasMore: page.hasMore };
    }
    if (!canViewInsuranceReceipts(currentUser)) return { records: [], total: 0, hasMore: false };
    const selected = insuranceReceipts.filter(record =>
      normalizeJalaliDateKey(record.dateJalali) >= normalizeJalaliDateKey(request.dateStart) &&
      normalizeJalaliDateKey(record.dateJalali) <= normalizeJalaliDateKey(request.dateEnd));
    const offset = request.offset ?? 0, limit = Math.min(200, Math.max(1, request.limit ?? 100));
    return { records: selected.slice(offset, offset + limit), total: selected.length, hasMore: offset + limit < selected.length };
  }, [insuranceReceipts, currentUser]);

  const getReportRangeSummary = useCallback(async (
    request: { rangeStart: string; rangeEnd: string },
  ): Promise<{
    appointmentCount: number;
    treatmentCount: number;
    paymentCount: number;
    realPaymentCount: number;
    discountPaymentCount: number;
    insuranceReceiptCount: number;
    treatmentGross: number;
    treatmentPatientShare: number;
    treatmentInsuranceShare: number;
    treatmentDiscount: number;
    paymentDiscount: number;
    paymentCash: number;
    paymentCard: number;
    insuranceReceived: number;
    expensesTotal: number;
  }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getReportRangeSummary) {
      return window.clinicStorage.getReportRangeSummary(request);
    }
    const normalize = (value: string) => normalizeJalaliDateKey(value);
    const within = (value: string) => {
      const date = normalize(value);
      return date >= normalize(request.rangeStart) && date <= normalize(request.rangeEnd);
    };
    const visibleTreatments = treatments.filter(record =>
      within(record.dateJalali) &&
      record.serviceRole !== 'insurance_claim' &&
      (!record.isHiddenFromReception || canManageHiddenTreatments(currentUser)) &&
      (!record.isInsuranceOnly || hasPermission(currentUser, 'view_insurance_only_treatments'))
    );
    const visiblePayments = payments.filter(record => within(record.dateJalali));
    const visibleReceipts = canViewInsuranceReceipts(currentUser)
      ? insuranceReceipts.filter(record => within(record.dateJalali))
      : [];
    const visibleExpenses = hasPermission(currentUser, 'view_accounting') ||
      hasPermission(currentUser, 'view_expenses') || hasPermission(currentUser, 'manage_expenses')
      ? expenses.filter(record => within(record.dateJalali))
      : [];
    const safeSum = (values: number[]) => {
      let total = 0;
      for (const value of values) {
        if (!Number.isSafeInteger(value) || value < 0) return 0;
        total += value;
        if (!Number.isSafeInteger(total)) return 0;
      }
      return total;
    };
    return {
      appointmentCount: appointments.filter(record => within(record.dateJalali)).length,
      treatmentCount: visibleTreatments.length,
      paymentCount: visiblePayments.length,
      realPaymentCount: visiblePayments.filter(record => !record.isFullDiscountZeroReceipt && record.netAmount > 0).length,
      discountPaymentCount: visiblePayments.filter(record => record.isFullDiscountZeroReceipt || record.discount > 0).length,
      insuranceReceiptCount: visibleReceipts.length,
      treatmentGross: safeSum(visibleTreatments.map(record => record.grossAmount)),
      treatmentPatientShare: safeSum(visibleTreatments.map(record => record.netPayable)),
      treatmentInsuranceShare: safeSum(visibleTreatments.map(record => record.insuranceShare)),
      treatmentDiscount: safeSum(visibleTreatments.map(record => record.discount)),
      paymentDiscount: safeSum(visiblePayments.map(record => record.discount)),
      paymentCash: safeSum(visiblePayments.filter(record => !record.isFullDiscountZeroReceipt && record.netAmount > 0).map(record => record.cashAmount || 0)),
      paymentCard: safeSum(visiblePayments.filter(record => !record.isFullDiscountZeroReceipt && record.netAmount > 0).map(record => record.cardAmount || 0)),
      insuranceReceived: safeSum(visibleReceipts.map(record => record.amount)),
      expensesTotal: safeSum(visibleExpenses.map(record => record.amount)),
    };
  }, [appointments, treatments, payments, insuranceReceipts, expenses, currentUser]);

  const getDashboardFinancialSummary = useCallback(async (
    request: { todayJalali: string; monthStart: string; monthEnd: string },
  ): Promise<{
    todayIncome: number;
    todayDebt: number;
    monthIncomeTotal: number;
    monthExpenseTotal: number;
    monthNetTotal: number;
    monthPeriodFinancials: Array<{ startDay: number; endDay: number; income: number; expense: number }>;
  }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getDashboardFinancialSummary) {
      return window.clinicStorage.getDashboardFinancialSummary(request);
    }
    const normalize = (value: string) => normalizeJalaliDateKey(value);
    const todayKey = normalize(request.todayJalali);
    const inRange = (dateValue: string, startDay: number, endDay: number) => {
      const key = normalize(dateValue);
      const prefix = normalize(request.monthStart).slice(0, 8);
      const day = Number(key.slice(8, 10));
      return key.startsWith(prefix) && day >= startDay && day <= endDay;
    };
    const todayIncome = payments.filter(payment => normalize(payment.dateJalali) === todayKey)
      .reduce((sum, payment) => sum + payment.netAmount, 0) +
      insuranceReceipts.filter(receipt => normalize(receipt.dateJalali) === todayKey)
        .reduce((sum, receipt) => sum + receipt.amount, 0);
    const todayDebt = patients.filter(patient => patient.isActive && patient.balance > 0)
      .reduce((sum, patient) => sum + patient.balance, 0);
    const monthPeriodFinancials = [[1, 7], [8, 14], [15, 21], [22, 31]].map(([startDay, endDay]) => ({
      startDay,
      endDay,
      income: payments.filter(payment => inRange(payment.dateJalali, startDay, endDay))
        .reduce((sum, payment) => sum + payment.netAmount, 0) +
        insuranceReceipts.filter(receipt => inRange(receipt.dateJalali, startDay, endDay))
          .reduce((sum, receipt) => sum + receipt.amount, 0),
      expense: expenses.filter(expense => inRange(expense.dateJalali, startDay, endDay))
        .reduce((sum, expense) => sum + expense.amount, 0),
    }));
    const monthIncomeTotal = monthPeriodFinancials.reduce((sum, period) => sum + period.income, 0);
    const monthExpenseTotal = monthPeriodFinancials.reduce((sum, period) => sum + period.expense, 0);
    return {
      todayIncome,
      todayDebt,
      monthIncomeTotal,
      monthExpenseTotal,
      monthNetTotal: monthIncomeTotal - monthExpenseTotal,
      monthPeriodFinancials,
    };
  }, [payments, insuranceReceipts, expenses, patients]);

  const getLatestPayments = useCallback(async (): Promise<PaymentRecord[]> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getLatestPayments) {
      const serialized = await window.clinicStorage.getLatestPayments();
      return parseStoredValue<PaymentRecord[]>(serialized, [], 'latest_payments');
    }
    const cachedPayments = recentActivityCacheRef.current.payments;
    const canViewAll = hasPermission(currentUser, 'view_all_payments') || hasPermission(currentUser, 'view_accounting');
    const visible = canViewAll
      ? cachedPayments
      : filterClinicActivityForUser(currentUser, cachedPayments, 'view_all_payments', getCurrentJalaliDate());
    return projectPaymentRecordsForPermission(currentUser, visible, getCurrentJalaliDate()).slice(0, 10);
  }, [currentUser]);


  const queryTreatments = useCallback(async (
    options: { fileNumber?: number; dateStart?: string; dateEnd?: string; doctorId?: string; limit?: number; offset?: number } = {},
  ): Promise<{ records: TreatmentRecord[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryTreatments) {
      const result = await window.clinicStorage.queryTreatments(options);
      return { records: parseStoredValue<TreatmentRecord[]>(result.value, [], 'queried_treatments'), total: result.total, hasMore: result.hasMore };
    }
    const selected = treatments.filter(record =>
      (options.fileNumber === undefined || record.fileNumber === options.fileNumber) &&
      (!options.doctorId || record.doctorId === options.doctorId) &&
      (!options.dateStart || normalizeJalaliDateKey(record.dateJalali) >= normalizeJalaliDateKey(options.dateStart)) &&
      (!options.dateEnd || normalizeJalaliDateKey(record.dateJalali) <= normalizeJalaliDateKey(options.dateEnd))
    );
    const offset = options.offset ?? 0, limit = Math.min(200, Math.max(1, options.limit ?? 100));
    return { records: selected.slice(offset, offset + limit), total: selected.length, hasMore: offset + limit < selected.length };
  }, [treatments]);

  const queryPayments = useCallback(async (
    options: { fileNumber?: number; dateStart?: string; dateEnd?: string; discountEmployeeId?: string; discountDoctorId?: string; discountCategory?: string; installmentPaymentKind?: string; installmentPlanId?: string; installmentId?: string; limit?: number; offset?: number } = {},
  ): Promise<{ records: PaymentRecord[]; total: number; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryPayments) {
      const result = await window.clinicStorage.queryPayments(options);
      return { records: parseStoredValue<PaymentRecord[]>(result.value, [], 'queried_payments'), total: result.total, hasMore: result.hasMore };
    }
    const selected = payments.filter(record =>
      (options.fileNumber === undefined || record.fileNumber === options.fileNumber) &&
      (!options.discountEmployeeId || record.discountEmployeeId === options.discountEmployeeId) &&
      (!options.discountDoctorId || record.discountDoctorId === options.discountDoctorId) &&
      (!options.discountCategory || record.discountCategory === options.discountCategory) &&
      (!options.installmentPaymentKind || record.installmentPaymentKind === options.installmentPaymentKind) &&
      (!options.installmentPlanId || record.installmentPlanId === options.installmentPlanId) &&
      (!options.installmentId || record.installmentId === options.installmentId) &&
      (!options.dateStart || normalizeJalaliDateKey(record.dateJalali) >= normalizeJalaliDateKey(options.dateStart)) &&
      (!options.dateEnd || normalizeJalaliDateKey(record.dateJalali) <= normalizeJalaliDateKey(options.dateEnd))
    );
    const offset = options.offset ?? 0, limit = Math.min(200, Math.max(1, options.limit ?? 100));
    return { records: selected.slice(offset, offset + limit), total: selected.length, hasMore: offset + limit < selected.length };
  }, [payments]);


  const getClaimTreatments = useCallback(async (claimIds: string[]): Promise<TreatmentRecord[]> => {
    if (!Array.isArray(claimIds) || !claimIds.length) return [];
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getClaimTreatments) {
      const serialized = await window.clinicStorage.getClaimTreatments(claimIds);
      return parseStoredValue<TreatmentRecord[]>(serialized, [], 'claim_treatments');
    }
    const ids = new Set(claimIds);
    const relevantClaims = claims.filter(claim => ids.has(claim.id));
    const treatmentIds = new Set(relevantClaims.map(claim => claim.treatmentId));
    const cachedTreatments = activityCacheRef.current.treatments;
    const billingRows = cachedTreatments.filter(treatment => treatmentIds.has(treatment.id));
    const parentIds = new Set(billingRows.map(row => row.parentTreatmentId).filter((id): id is string => Boolean(id)));
    return cachedTreatments.filter(treatment => treatmentIds.has(treatment.id) || parentIds.has(treatment.id));
  }, [claims]);

  const getPatientTreatments = useCallback(async (
    fileNumber: number,
    options: { limit?: number; offset?: number } = {},
  ): Promise<{ records: TreatmentRecord[]; total: number; hasMore: boolean }> => {
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0) return { records: [], total: 0, hasMore: false };
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientTreatments) {
      const result = await window.clinicStorage.getPatientTreatments(fileNumber, options);
      const records = parseStoredValue<TreatmentRecord[]>(result.value, [], 'patient_treatments');
      cachePatientActivityRows('treatments', fileNumber, records);
      return { records, total: result.total, hasMore: result.hasMore };
    }
    const cachedTreatments = activityCacheRef.current.treatments;
    const canViewAll = hasPermission(currentUser, 'view_treatments') && hasPermission(currentUser, 'view_all_treatments');
    const visible = (canViewAll ? cachedTreatments : filterClinicActivityForUser(currentUser, cachedTreatments, 'view_all_treatments', getCurrentJalaliDate()))
      .filter(record => record.fileNumber === fileNumber &&
        (!record.isHiddenFromReception || canManageHiddenTreatments(currentUser)) &&
        (!record.isInsuranceOnly || hasPermission(currentUser, 'view_insurance_only_treatments')) &&
        record.serviceRole !== 'insurance_claim')
      .map(record => canViewTreatments ? redactTreatmentForPermission(currentUser, record) : record);
    const offset = options.offset ?? 0;
    const limit = Math.min(200, Math.max(1, options.limit ?? 100));
    const records = visible.slice(offset, offset + limit);
    cachePatientActivityRows('treatments', fileNumber, records);
    return { records, total: visible.length, hasMore: offset + limit < visible.length };
  }, [currentUser]);

  const getPatientTreatmentOverview = useCallback(async (
    fileNumber: number,
    insurerId: string | null = null,
    referralLetter: PatientReferralLetter | null = null,
  ): Promise<{
    toothNumbers: number[];
    referralInsuranceUsage: number | null;
  }> => {
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0) {
      return { toothNumbers: [], referralInsuranceUsage: null };
    }
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientTreatmentOverview) {
      return window.clinicStorage.getPatientTreatmentOverview({ fileNumber, insurerId, referralLetter });
    }
    const scopedRows = treatments.filter(record => record.fileNumber === fileNumber);
    const canViewAll = hasPermission(currentUser, 'view_treatments') && hasPermission(currentUser, 'view_all_treatments');
    const visibleRows = (canViewAll ? scopedRows : filterClinicActivityForUser(currentUser, scopedRows, 'view_all_treatments', getCurrentJalaliDate()))
      .filter(record =>
        (!record.isHiddenFromReception || canManageHiddenTreatments(currentUser)) &&
        (!record.isInsuranceOnly || hasPermission(currentUser, 'view_insurance_only_treatments')) &&
        record.serviceRole !== 'insurance_claim'
      );
    const toothNumbers = [...new Set(visibleRows.map(record => Number(record.toothNumber))
      .filter(value => Number.isSafeInteger(value) && value > 0))].sort((left, right) => left - right);
    const referralInsuranceUsage = referralLetter && insurerId
      ? getReferralInsuranceUsage(claims, scopedRows, referralLetter, fileNumber)
      : 0;
    return { toothNumbers, referralInsuranceUsage };
  }, [currentUser, treatments, claims]);

  const getPatientPayments = useCallback(async (
    fileNumber: number,
    options: { limit?: number; offset?: number } = {},
  ): Promise<{ records: PaymentRecord[]; total: number; hasMore: boolean }> => {
    if (!Number.isSafeInteger(fileNumber) || fileNumber <= 0) return { records: [], total: 0, hasMore: false };
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getPatientPayments) {
      const result = await window.clinicStorage.getPatientPayments(fileNumber, options);
      const records = parseStoredValue<PaymentRecord[]>(result.value, [], 'patient_payments');
      cachePatientActivityRows('payments', fileNumber, records);
      return { records, total: result.total, hasMore: result.hasMore };
    }
    const cachedPayments = activityCacheRef.current.payments;
    const canViewAll = hasPermission(currentUser, 'view_all_payments') || hasPermission(currentUser, 'view_accounting');
    const visible = (canViewAll ? cachedPayments : filterClinicActivityForUser(currentUser, cachedPayments, 'view_all_payments', getCurrentJalaliDate()))
      .filter(payment => payment.fileNumber === fileNumber);
    const projected = projectPaymentRecordsForPermission(currentUser, visible, getCurrentJalaliDate());
    const offset = options.offset ?? 0;
    const limit = Math.min(200, Math.max(1, options.limit ?? 100));
    const records = projected.slice(offset, offset + limit);
    cachePatientActivityRows('payments', fileNumber, records);
    return { records, total: projected.length, hasMore: offset + limit < projected.length };
  }, [currentUser]);

  const queryInventoryTransactions = useCallback(async (
    request: { query?: string; type?: 'all' | 'in' | 'out'; sort?: 'newest' | 'oldest'; limit?: number; cursor?: number | null } = {},
  ): Promise<{ records: InventoryTransaction[]; total: number; nextCursor: number | null; hasMore: boolean }> => {
    if (isPackagedDesktopRuntime() && window.clinicStorage?.queryInventoryTransactions) {
      const page = await window.clinicStorage.queryInventoryTransactions(request);
      return {
        records: parseStoredValue<InventoryTransaction[]>(page.value, [], 'inventory_transactions_page'),
        total: page.total, nextCursor: page.nextCursor, hasMore: page.hasMore,
      };
    }
    const selected = filterInventoryTransactions(inventoryTransactions, request.query || '', request.type || 'all', request.sort || 'newest');
    const limit = Math.min(200, Math.max(1, request.limit ?? 100));
    const offset = Math.max(0, request.cursor ?? 0);
    const records = selected.slice(offset, offset + limit);
    const hasMore = offset + records.length < selected.length;
    return { records, total: selected.length, nextCursor: hasMore ? offset + records.length : null, hasMore };
  }, [inventoryTransactions]);

  const canViewPatientInstallments = hasPermission(currentUser, 'view_patient_installments') || hasPermission(currentUser, 'manage_installments_restricted') || hasPermission(currentUser, 'pay_installments') || hasPermission(currentUser, 'create_installment_plans') || hasPermission(currentUser, 'delete_payments') || canViewAllInstallments(currentUser);
  // Full installment history can grow over time. Keep the permission-filtered
  // client projection stable across unrelated provider renders, and invalidate it
  // whenever its data, session, permissions, or selected patient changes.
  const clientInstallmentPlans = useMemo(
    () => projectInstallmentPlansForClient(
      installmentPlans,
      currentUser,
      activePatient?.fileNumber ?? null,
      canExposeClinicData,
      canViewPatientInstallments,
    ),
    [installmentPlans, currentUser, activePatient?.fileNumber, canExposeClinicData, canViewPatientInstallments],
  );
  const canViewTariffCatalogue = ([
    'view_tariffs', 'manage_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
  ] as const).some(permission => hasPermission(currentUser, permission));
  const canViewTreatmentTariffs = hasPermission(currentUser, 'create_treatments') || hasPermission(currentUser, 'edit_treatments');
  const canViewInsuranceDirectory = ([
    'view_insurance', 'create_insurance', 'edit_insurance', 'delete_insurance', 'approve_insurance',
  ] as const).some(permission => hasPermission(currentUser, permission));
  const canViewInsurerReferences = canViewInsuranceDirectory || ([
    'view_tariffs', 'manage_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
    'submit_insurance_claims', 'receive_insurance_payments', 'create_treatments', 'edit_treatments',
    'create_referral_letters',
  ] as const).some(permission => hasPermission(currentUser, permission));
  const canViewInsuranceWorklistData = canViewInsuranceWorklist(currentUser);
  const canViewExpenses = (['view_accounting', 'manage_expenses', 'view_expenses', 'edit_expenses', 'delete_expenses', 'approve_expenses'] as const)
    .some(permission => hasPermission(currentUser, permission));
  const canViewStaff = canReadStaffCollection(currentUser);
  const canViewShifts = (['view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts'] as const)
    .some(permission => hasPermission(currentUser, permission));
  const canReadPayrollShifts = canReadPayrollShiftData(currentUser);
  const canViewCommissions = hasPermission(currentUser, 'settle_doctors') || hasPermission(currentUser, 'view_payroll');
  const canViewInventory = hasPermission(currentUser, 'view_inventory') || hasPermission(currentUser, 'manage_inventory') || hasPermission(currentUser, 'export_inventory') || hasPermission(currentUser, 'create_inventory_items') || hasPermission(currentUser, 'edit_inventory_items') || hasPermission(currentUser, 'delete_inventory_items') || hasPermission(currentUser, 'adjust_inventory');
  const canViewInventoryTransactions = hasPermission(currentUser, 'view_inventory_transactions') || hasPermission(currentUser, 'manage_inventory') || hasPermission(currentUser, 'adjust_inventory');
  const canViewPayroll = (['view_payroll', 'manage_payroll_adjustments', 'settle_doctors', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'] as const)
    .some(permission => hasPermission(currentUser, permission));
  const clientWorkDay = canExposeClinicData
    ? { ...workDay, snapshot: hasPermission(currentUser, 'view_accounting') ? workDay.snapshot : undefined }
    : { dateJalali: '', isOpen: false, openedAtJalali: '' };
  const patientSelectionState = useRef({ canExposeClinicData, currentUser });
  patientSelectionState.current = { canExposeClinicData, currentUser };
  const installmentSelectionFileNumber = useRef<number | null>(null);
  const selectActivePatient = useCallback((candidate: Patient | null) => {
    const state = patientSelectionState.current;
    const canOpenPatientRecord = Boolean(state.currentUser &&
      hasPermission(state.currentUser, 'access_patients_page') &&
      hasPermission(state.currentUser, 'view_patients') &&
      hasPermission(state.currentUser, 'open_patient_record'));
    if (!state.canExposeClinicData || !candidate || !canOpenPatientRecord) {
      setActivePatient(null);
      setActiveReferralLetterId(null);
      installmentSelectionFileNumber.current = null;
      if (state.currentUser?.role !== 'manager' && !canViewAllInstallments(state.currentUser)) {
        setTransientInstallmentPlans([]);
        // The App shell can clear patient context while the login screen is mounted.
        // Never send a storage IPC request until an authenticated clinic session exists.
        if (state.canExposeClinicData && state.currentUser &&
            isPackagedDesktopRuntime()) {
          window.clinicStorage?.clearInstallmentSelection?.().catch((error) =>
            console.error('Could not clear the restricted installment selection:', error)
          );
        }
      }
      return;
    }
    const storedPatient = getPatientById(candidate.id);
    setActivePatient(storedPatient && storedPatient.isActive ? storedPatient : null);
    setActiveReferralLetterId(null);
    const user = state.currentUser;
    const needsPatientScopedPlans = Boolean(user && !canViewAllInstallments(user) &&
      (hasPermission(user, 'view_patient_installments') || hasPermission(user, 'manage_installments_restricted') || hasPermission(user, 'pay_installments') || hasPermission(user, 'create_installment_plans') || hasPermission(user, 'delete_payments')));
    if (!storedPatient || !needsPatientScopedPlans) {
      installmentSelectionFileNumber.current = null;
      if (!canViewAllInstallments(user)) setTransientInstallmentPlans([]);
      return;
    }
    const fileNumber = storedPatient.fileNumber;
    installmentSelectionFileNumber.current = fileNumber;
    setTransientInstallmentPlans([]);
    if (isPackagedDesktopRuntime() && window.clinicStorage?.getInstallmentPlansForPatient) {
      window.clinicStorage.getInstallmentPlansForPatient(fileNumber).then((serialized) => {
        if (installmentSelectionFileNumber.current !== fileNumber) return;
        const parsed: unknown = JSON.parse(serialized || '[]');
        if (Array.isArray(parsed) && parsed.every(isStoredRecord)) setTransientInstallmentPlans(parsed as unknown as InstallmentPlan[]);
      }).catch((error) => {
        if (installmentSelectionFileNumber.current === fileNumber) setTransientInstallmentPlans([]);
        console.error('Could not load the selected patient installment plans:', error);
      });
    } else {
      setTransientInstallmentPlans(installmentPlansStateRef.current.filter((plan) => plan.fileNumber === fileNumber));
    }
  }, [getPatientById]);

  return (
    <ClinicContext.Provider
      value={{
        currentUser: clientCurrentUser,
        securityStatus,
        authBootstrapStatus,
        authBootstrapMessage,
        recoveryEnrollmentRequired,
        getPendingRecoveryCode,
        exportRecoveryFile,
        confirmRecoveryCode,
        startClinicRecoveryCodeRotation,
        exportClinicTransferPackage,
        importClinicTransferPackage,
        recoverManagerPassword,
        exportManagerRecoverySupportRequest,
        recoverManagerPasswordWithSupport,
        storageWarning,
        storageRecoveryMessage,
        storageOperationError,
        dismissStorageWarning,
        login,
        changeOwnPassword,
        logout,
        users: clientUsers,
        hasExistingUsers: authBootstrapStatus === 'login' || users.length > 0 || Boolean(securityStatus?.locked),
        initializeFirstManager,
        addUser,
        updateUser,
        updateOwnToothNumberDisplay,
        resetUserPassword,
        updateUserPermissions,
        clinicIdentity,
        updateClinicIdentity,
        activeModule,
        setActiveModule,
        patients: clientPatients,
        activePatient: clientActivePatient,
        setActivePatient: selectActivePatient,
        activeReferralLetterId,
        setActiveReferralLetterId,
        searchPatient,
        searchPatients,
        queryPatients,
        getPatientOrganizationOptions,
        getPatientByFileNumber,
        getPatientById,
        addPatient,
        updatePatient,
        appointments: clientAppointments,
        queryAppointments,
        getAppointmentCountsByDate,
        addAppointment,
        updateAppointment,
        cancelAppointment,
        deleteAppointment,
        treatments: clientTreatments,
        getLatestTreatments,
        queryTreatments,
        getPatientTreatments,
        getPatientTreatmentOverview,
        addTreatment,
        waitForTreatmentPersistence,
        updateTreatment,
        deleteTreatment,
        payments: clientPayments,
        getLatestPayments,
        getPaymentSummary,
        getEmployeeDiscountTotals,
        getDoctorReportSummary,
        getDoctorPayrollMonthlyTotals,
        queryReportDebtors,
        queryPatientReferralsByInsurer,
        queryReportAppointments,
        queryReportExpenses,
        queryExpenses,
        getExpenseAccountingSummary,
        queryInsuranceReceipts,
        queryAuditLogs,
        getInsuranceClaimAccountingSummary,
        getInsuranceReceiptTotalByClaim,
        queryReportInsuranceReceipts,
        getReportRangeSummary,
        getDashboardFinancialSummary,
        queryPayments,
        getPatientPayments,
        getClaimTreatments,
        addPayment,
        updatePayment,
        deletePayment,
        setEmployeeDiscountDeduction,
        installmentPlans: clientInstallmentPlans,
        organizationInstallmentDues: exposeRecordsToClient(canExposeClinicData && canViewAllInstallments(currentUser), organizationInstallmentDues),
        addInstallmentPlan,
        createInstallmentPlanWithDownpayment,
        payInstallment,
        voidInstallmentPlan,
        insurers: exposeRecordsToClient(canExposeClinicData && canViewInsurerReferences, insurers),
        tariffs: exposeRecordsToClient(canExposeClinicData && (canViewTariffCatalogue || canViewTreatmentTariffs), tariffs),
        claims: exposeRecordsToClient(canExposeClinicData && canViewInsuranceWorklistData, claims),
        insuranceReceipts: exposeRecordsToClient(canExposeClinicData && canViewInsuranceReceipts(currentUser), insuranceReceipts),
        addInsuranceCompany,
        updateInsuranceCompany,
        addTariff,
        updateTariff,
        deactivateTariff,
        updateClaimDecision,
        updateClaimAmounts,
        updateClaimReview,
        closeInsuranceClaim,
        updateClaimPhotos,
        updateReferralLetterMaterials,
        submitClaimBatch,
        expenses: exposeRecordsToClient(canExposeClinicData && canViewExpenses, expenses),
        addExpense,
        staffList: exposeRecordsToClient(canExposeClinicData && canViewStaff, filterStaffListForPermission(currentUser, staffList)),
        addStaff,
        updateStaff,
        addPayrollAdjustment,
        addStaffPayrollPayment,
        setPayrollAdjustmentDeduction,
        shifts: exposeRecordsToClient(canExposeClinicData && (canViewShifts || canReadPayrollShifts), shifts.map((shift) => redactShiftForPayroll(currentUser, shift))),
        addShift,
        updateShiftPresence,
        updateShiftDate,
        doctorPayrollPayments: exposeRecordsToClient(canExposeClinicData && canViewPayroll, doctorPayrollPayments),
        addDoctorPayrollPayment,
        doctorCommissionPayments: exposeRecordsToClient(canExposeClinicData && canViewCommissions, doctorCommissionPayments),
        addDoctorCommissionPayment,
        inventory: exposeRecordsToClient(canExposeClinicData && canViewInventory, inventory),
        inventoryTransactions: exposeRecordsToClient(canExposeClinicData && canViewInventoryTransactions, inventoryTransactions),
        queryInventoryTransactions,
        addInventoryItem,
        updateInventoryItem,
        deactivateInventoryItem,
        recordStockMovement,
        configurableOptions: exposeRecordsToClient(canExposeClinicData, configurableOptions),
        getOptionsFor: (categoryKey) => canExposeClinicData ? getOptionsFor(categoryKey) : [],
        addConfigurableOption,
        updateConfigurableOption,
        featureFlags: exposeRecordsToClient(canExposeClinicData, featureFlags),
        isFeatureLocked,
        toggleFeatureLock,
        auditLogs: exposeRecordsToClient(canExposeClinicData && (hasPermission(currentUser, 'view_audit') || hasPermission(currentUser, 'export_audit')), auditLogs),
        logAuditEvent,
        workDay: clientWorkDay,
        closeWorkDay,
        reopenWorkDay,
        exportBaseDataPackage,
        importBaseDataPackage,
        exportBackup,
        restoreBackup,
      }}
    >
      {children}
    </ClinicContext.Provider>
  );
};

// Optional context access is required by shell UI shown before ClinicProvider (e.g. license activation).
export const useClinicOptional = () => useContext(ClinicContext);

export const useClinic = () => {
  const context = useContext(ClinicContext);
  if (!context) {
    throw new Error('useClinic must be used within a ClinicProvider');
  }
  return context;
};
