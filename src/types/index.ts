/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import permissionRegistry from '../../shared/permission-registry.json';

export type UserRole = keyof typeof permissionRegistry.roles;
export type Permission = keyof typeof permissionRegistry.permissions;

export type ToothNumberDisplay = 'fdi' | 'palmer';

export interface User {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  roleTitle: string;
  avatar?: string;
  permissions: Permission[];
  isActive: boolean;
  lastLoginJalali?: string;
  /** PBKDF2 password hash; never store plaintext passwords. */
  passwordHash?: string;
  /** Requires a unique password before the user can access clinic records. */
  mustChangePassword?: boolean;
  /** Nullable only for legacy accounts; newly created staff accounts require an active Staff link. */
  staffId?: string | null;
  /** Additive permission-schema migration marker. */
  permissionSchemaVersion?: number;
  /** Per-user notation preference; clinical tooth numbers remain stored canonically as FDI. */
  toothNumberDisplay?: ToothNumberDisplay;
}

export interface PatientReferralLetter {
  id: string;
  insurerId: string;
  insurerName: string;
  number: string;
  dateJalali: string;
  /** Patient's contractual franchise for this specific referral letter (0–100). */
  franchisePercent?: number;
  /** Maximum cumulative insurer share allowed for this referral letter. */
  insuranceCapAmount?: number;
  preOpPhotoReceived?: boolean;
  postOpPhotoReceived?: boolean;
  cbctPhotoReceived?: boolean;
  createdAtJalali: string;
}

export interface Patient {
  id: string;
  fileNumber: number; // sequential, never recycled
  /** Structured tooth/surface chart data, protected by dedicated dental-chart permissions. */
  dentalChart?: ToothSurfaceSelection[];
  nationalId: string; // unique 10 digits
  firstName: string;
  lastName: string;
  fatherName?: string;
  birthDateJalali?: string;
  gender: 'مرد' | 'زن' | '';
  phone?: string;
  mobile: string;
  address?: string;
  organizationName?: string;
  job?: string;
  education?: string;
  maritalStatus?: string;
  acquaintance?: string;
  referrer?: string;
  primaryDoctorId: string;
  primaryDoctorName: string;
  insuranceNumber?: string;
  insuranceExpiry?: string;
  referralLetters?: PatientReferralLetter[];
  drugAllergies?: string;
  chronicDiseases?: string;
  currentMedications?: string;
  imagingHandedToReception: boolean;
  registrationDateJalali: string;
  lastVisitJalali: string;
  balance: number; // positive = patient owes (debtor), negative = patient credit, 0 = settled
  installmentBalance?: number; // outstanding amount assigned to installment plans
  isActive: boolean;
  notes?: string;
}

export type AppointmentStatus = 'done' | 'visiting' | 'registered' | 'waiting' | 'cancelled';

export interface Appointment {
  id: string;
  fileNumber?: number;
  patientName: string;
  patientPhone: string;
  doctorId: string;
  doctorName: string;
  dateJalali: string; // e.g. 1404/06/25
  time: string; // e.g. 09:00
  durationMinutes: number; // default 1
  reason: string;
  amount?: number;
  status: AppointmentStatus;
  followUp?: string;
  followUpBy?: string;
  createdBy: string;
  createdAtJalali: string;
  cancelReason?: string;
  /** Soft-deleted appointments stay in storage for referential and backup safety. */
  isDeleted?: boolean;
}

export interface ToothSurfaceSelection {
  toothNumber: number;
  surfaces: ('O' | 'M' | 'D' | 'B' | 'L')[]; // Occlusal, Mesial, Distal, Buccal, Lingual
}

export interface TreatmentRecord {
  id: string;
  fileNumber: number;
  patientName: string;
  doctorId: string;
  doctorName: string;
  assistantId?: string;
  assistantName?: string;
  serviceCode: string;
  serviceName: string;
  toothNumber: number;
  surfaces?: string[];
  toothSurface?: string;
  dateJalali: string;
  time: string;
  grossAmount: number;
  insuranceShare: number;
  patientShare: number;
  discount: number;
  discountReason?: string;
  isFullDiscount?: boolean;
  netPayable: number;
  isFullySettled?: boolean;
  insuranceName?: string;
  insurerId?: string;
  referralLetterId?: string;
  isInsuranceOnly?: boolean;
  /** Marks a service that must be treated as free because its effective referral franchise is zero; excluded from insurer claims. */
  isFreeByZeroFranchise?: boolean;
  /** performed is a real clinical service; insurance_claim is a non-financial billing line. */
  serviceRole?: 'performed' | 'insurance_claim';
  parentTreatmentId?: string;
  /** Exact tariff version used for the performed clinical service. */
  performedTariffId?: string;
  insuranceClaimBaseAmount?: number;
  insuranceClaimServiceName?: string;
  insuranceClaimServiceCode?: string;
  insuranceClaimTariffVersion?: string;
  franchisePercent?: number;
  franchiseAmount?: number;
  /** Immutable calculation snapshot for referral-letter cap overflow handling. */
  referralInsuranceCapAmount?: number;
  referralInsuranceUsedBefore?: number;
  referralInsuranceRemainingBefore?: number;
  insuranceShareBeforeCap?: number;
  referralCapExcessToPatient?: number;
  referralCapOverrunConfirmed?: boolean;
  letterOfIntroNumber?: string;
  letterOfIntroDateJalali?: string;
  insurancePolicyNumber?: string;
  isHiddenFromReception?: boolean;
  tariffVersion: string;
  notes?: string;
  createdBy: string; // User who recorded this (independent from performing doctor)
  createdAtJalali: string;
}

export interface PaymentRecord {
  id: string;
  receiptNumber: number;
  fileNumber: number;
  patientName: string;
  grossAmount: number;
  discount: number;
  discountReason?: string;
  discountCategory?: 'doctor' | 'clinic' | 'employee';
  discountDoctorId?: string;
  discountEmployeeId?: string;
  discountEmployeeName?: string;
  discountDeductFromSalary?: boolean;
  isFullDiscountZeroReceipt?: boolean; // Section 14.7: 100% discount, zero receipt, not added to cash register
  netAmount: number;
  cashAmount: number;
  cardAmount: number;
  paymentMethod: string;
  trackingNumber?: string;
  dateJalali: string;
  time: string;
  notes?: string;
  installmentPlanId?: string;
  installmentId?: string;
  installmentPaymentKind?: 'installment' | 'downpayment';
  createdBy: string;
}

export interface InstallmentItem {
  id: string;
  installmentIndex: number;
  dueDateJalali: string;
  amount: number;
  paidAmount: number;
  status: 'unpaid' | 'paid' | 'partial';
  paidDateJalali?: string;
}

export interface InstallmentPlan {
  id: string;
  planNumber: number;
  fileNumber: number;
  patientName: string;
  totalAmount: number;
  downpayment: number;
  installmentCount: number;
  firstDueDateJalali: string;
  status: 'active' | 'completed' | 'voided';
  balanceTransferred?: boolean; // true when this plan moved debt into the separate installment balance
  notes?: string;
  installments: InstallmentItem[];
  createdBy: string;
  createdAtJalali: string;
}

export interface InsuranceCompany {
  id: string;
  name: string;
  contractNumber: string;
  validityJalali: string;
  capAmount?: number | null; // Section 14.12: Optional / nullable - empty means no cap
  isActive: boolean;
  notes?: string;
}

export interface TariffItem {
  id: string;
  /** Required for insurance tariffs; omitted for independent free tariffs. */
  insuranceId?: string;
  tariffType?: 'free' | 'insurance';
  serviceCode: string;
  serviceName: string;
  freePrice: number;
  contractPrice: number;
  insuranceShare: number;
  patientShare: number;
  version: string;
  validFromJalali: string;
  isActive?: boolean;
}

export interface InsuranceClaim {
  id: string;
  fileNumber: number;
  patientName: string;
  patientNationalId?: string;
  patientPhone?: string;
  insurerId: string;
  insurerName: string;
  referralLetterId?: string;
  isInsuranceOnly?: boolean;
  treatmentId: string;
  serviceName: string;
  isImplant?: boolean; // Section 14.9
  letterOfIntroDateJalali?: string; // تاریخ معرفی‌نامه
  letterOfIntroNumber?: string;
  insurancePolicyNumber?: string;
  preOpPhotoReceived?: boolean; // عکس قبل از درمان دریافت شد
  postOpPhotoReceived: boolean; // عکس پایان کار دریافت شد
  cbctPhotoReceived?: boolean; // برای بیمار ایمپلنت: عکس CBCT دریافت شد
  submissionStatus: 'unsubmitted' | 'submitted'; // ارسال نشده / ارسال شده
  submissionDateJalali?: string;
  submittedBy?: string;
  submissionBatchNo?: string;
  /** Expected net insurer share after referral franchise and applicable limits. */
  expectedInsuranceAmount?: number;
  /** Full performed-treatment gross amount captured when the insurance claim is created. */
  grossTreatmentAmount?: number;
  /** Amount calculated from the insurance tariff and submitted as the claim base. */
  claimedAmount: number;
  acceptedAmount: number;
  rejectedAmount: number;
  status: 'submitted' | 'accepted' | 'rejected' | 'paid';
  managerDecision?: 'transfer_to_patient' | 'discount' | 'remain_receivable';
  /** Date the manager finalized the insurer deduction decision. */
  decisionDateJalali?: string;
  decisionAppliedToPatient?: boolean;
  decisionNotes?: string;
  /** Closed in the insurance workflow; retained in accounting history. */
  isClosed?: boolean;
  closedAtJalali?: string;
  closedBy?: string;
}

export interface InsuranceReceiptRecord {
  id: string; claimId: string; treatmentId: string; doctorId: string; doctorName: string;
  fileNumber: number; patientName: string; insurerId: string; insurerName: string;
  amount: number; dateJalali: string; method: string; trackingNumber?: string; note?: string; createdBy: string;
}

export interface DoctorCommissionPayment {
  id: string;
  doctorId: string;
  doctorName: string;
  periodType: 'patient_month' | 'insurance_quarter';
  periodKey: string;
  amount: number;
  paidAtJalali: string;
  paidBy: string;
  method?: string;
  note?: string;
}

export interface DoctorPayrollPayment {
  id: string;
  doctorId: string;
  doctorName: string;
  periodKey: string;
  paidAtJalali: string;
  paidBy: string;
  method: string;
  purpose: string;
  allocations: { bucket: 'free' | 'franchise' | 'insurance'; amount: number }[];
}

export interface ExpenseRecord {
  id: string;
  dateJalali: string;
  category: string;
  amount: number;
  method: string;
  description: string;
  createdBy: string;
}

export interface StaffPayrollAdjustment {
  id: string;
  category: 'fine' | 'personal_service' | 'family_service' | 'bonus' | 'other';
  direction: 'addition' | 'deduction';
  dateJalali: string;
  amount: number;
  reason: string;
  createdBy: string;
  sourcePaymentId?: string;
  deductFromSalary?: boolean;
}

export interface StaffPayrollPayment {
  id: string;
  periodKey: string;
  amount: number;
  paidAtJalali: string;
  paidBy: string;
  method: string;
  note?: string;
}

export interface DoctorCommissionRateHistory {
  effectiveFrom: string;
  rates: { free: number; franchise: number; insurance: number };
  insuranceBasis: 'receipts' | 'services';
  schedules: { free: 'monthly' | 'quarterly'; franchise: 'monthly' | 'quarterly'; insurance: 'monthly' | 'quarterly' };
}

export interface Staff {
  id: string;
  fullName: string;
  nationalId: string;
  phone: string;
  role: 'doctor' | 'assistant' | 'receptionist' | 'insurance_manager' | 'accountant' | 'manager' | 'tech_admin';
  payModel: 'fixed' | 'shift' | 'hourly' | 'fixed_overtime' | 'percentage';
  baseRate: number; // Monthly fixed or per shift rate or hourly rate
  overtimeRate?: number;
  doctorCommissionRate?: number; // legacy single commission rate
  doctorCommissionRates?: { free: number; franchise: number; insurance: number };
  insuranceCommissionBasis?: 'receipts' | 'services';
  doctorCommissionSchedules?: { free: 'monthly' | 'quarterly'; franchise: 'monthly' | 'quarterly'; insurance: 'monthly' | 'quarterly' };
  doctorCommissionRateHistory?: DoctorCommissionRateHistory[];
  status: 'active' | 'inactive';
  startDateJalali: string;
  bankInfo?: string;
  notes?: string;
  payrollAdjustments?: StaffPayrollAdjustment[];
  payrollPayments?: StaffPayrollPayment[];
}

export interface StaffShift {
  id: string;
  staffId: string;
  staffName: string;
  dateJalali: string;
  startTime: string;
  endTime: string;
  doctorIds: string[]; // can cover 2 doctors -> counts as 2 shift units
  doctorNames: string[];
  shiftUnits: number; // e.g. 1 or 2
  presence: 'present' | 'absent' | 'leave' | 'delay';
  overtimeHours: number;
  createdBy: string;
  notes?: string;
}

export interface StaffAdvance {
  id: string;
  staffId: string;
  staffName: string;
  amount: number;
  dateJalali: string;
  reason: string;
  createdBy: string;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: 'consumables' | 'tools';
  categoryLabel: string;
  quantity: number;
  alertThreshold: number;
  unit: string;
  status: 'normal' | 'low' | 'depleted';
  lastRestockedJalali?: string;
  /** Soft-delete flag; absent legacy values are treated as active. */
  isActive?: boolean;
}

export interface InventoryTransaction {
  id: string;
  itemId: string;
  itemName: string;
  type: 'in' | 'out';
  quantity: number;
  dateJalali: string;
  description: string;
  createdBy: string;
}

export interface ConfigurableOption {
  id: string;
  categoryKey:
    | 'education'
    | 'maritalStatus'
    | 'job'
    | 'acquaintance'
    | 'expenseCategory'
    | 'paymentMethod'
    | 'followUp';
  label: string;
  sortOrder: number;
  isActive: boolean;
}

export interface FeatureFlag {
  id: string;
  key: string;
  name: string;
  module: string;
  isLocked: boolean; // locked by technical supervisor
  description: string;
  lastModifiedJalali: string;
  modifiedBy: string;
  isPermanent?: boolean; // permanent core features cannot be locked
}

export interface AuditLog {
  id: string;
  timestampJalali: string;
  actorId: string;
  actorName: string;
  module: string;
  action: string;
  target?: string;
  details?: string;
  reason?: string;
  outcome: 'success' | 'failure';
  /** Main-process generated financial audit metadata; never accepted from Renderer. */
  treatmentId?: string;
  occurredAtUtc?: string;
  changedFields?: string[];
  previousValues?: Record<string, number | string | boolean | null>;
  newValues?: Record<string, number | string | boolean | null>;
}

export interface WorkDay {
  dateJalali: string;
  isOpen: boolean;
  openedAtJalali: string;
  closedAtJalali?: string;
  closedBy?: string;
  reopenReason?: string;
  reopenedBy?: string;
  snapshot?: {
    appointmentsCount: number;
    treatmentsCount: number;
    grossRevenue: number;
    insuranceCollected?: number;
    cashCollected: number;
    posCollected: number;
    expensesTotal: number;
    inventoryChanges: number;
  };
}

export interface ClinicIdentity {
  name: string;
  /** Optional clinic logo stored as a validated, compact image data URL. */
  logoDataUrl?: string;
  subtitle: string;
  phone: string;
  address: string;
  website?: string;
  licenseNumber: string;
  backupAuto: boolean;
  backupTime: string;
  lastBackupJalali: string;
  workingYear: string;
  /** False only for a fresh installation until the owner completes first-run setup. */
  setupCompleted?: boolean;
}
