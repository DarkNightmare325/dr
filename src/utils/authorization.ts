import type { Appointment, InstallmentPlan, PaymentRecord, Permission, Patient, Staff, StaffShift, TreatmentRecord, User } from '../types';
import permissionRegistry from '../../shared/permission-registry.json';
import permissionPolicy from '../../shared/permission-policy.json';

type PermissionSubject = ({ role: string; permissions: readonly string[] }) | null | undefined;

export function isKnownPermission(permission: string): permission is Permission {
  return Object.prototype.hasOwnProperty.call(permissionRegistry.permissions, permission);
}

const MANAGER_ONLY_PERMISSIONS = new Set<string>(permissionPolicy.managerOnly);
const UNAVAILABLE_PERMISSIONS = new Set<string>(permissionPolicy.unavailable);
const SYSTEM_ONLY_PERMISSIONS = new Set<string>(permissionPolicy.systemOnly || []);
const ROLE_RESTRICTED_PERMISSION_IDS = (permissionPolicy as { roleRestricted?: Record<string, string[]> }).roleRestricted || {};
type PermissionTreeNode = { id: string; label: string; permission?: string; children?: PermissionTreeNode[] };
const collectActivePermissionIds = (node: PermissionTreeNode): string[] => [
  ...(typeof node.permission === 'string' ? [node.permission] : []),
  ...(node.children || []).flatMap(collectActivePermissionIds),
];
export const ACTIVE_PERMISSION_ORDER = Object.values(permissionRegistry.permissionTree).flatMap(node =>
  collectActivePermissionIds(node as PermissionTreeNode)
);
const ACTIVE_PERMISSION_IDS = new Set<string>(ACTIVE_PERMISSION_ORDER);
const PERMISSION_TREE_ROOTS = Object.values(permissionRegistry.permissionTree) as PermissionTreeNode[];

function findPermissionPath(nodes: PermissionTreeNode[], permission: string, parents: string[] = []): string[] | null {
  for (const node of nodes) {
    const path = typeof node.permission === 'string' ? [...parents, node.permission] : parents;
    if (node.permission === permission) return path;
    const nested = node.children ? findPermissionPath(node.children, permission, path) : null;
    if (nested) return nested;
  }
  return null;
}
function findPermissionNode(nodes: PermissionTreeNode[], permission: string): PermissionTreeNode | null {
  for (const node of nodes) {
    if (node.permission === permission) return node;
    const nested = node.children ? findPermissionNode(node.children, permission) : null;
    if (nested) return nested;
  }
  return null;
}
function collectPermissionSubtree(node: PermissionTreeNode): string[] {
  return [...(typeof node.permission === 'string' ? [node.permission] : []), ...(node.children || []).flatMap(collectPermissionSubtree)];
}
export function normalizePermissionTreeSelection(permissions: readonly string[]): Permission[] {
  const selected = new Set<string>();
  for (const permission of permissions) findPermissionPath(PERMISSION_TREE_ROOTS, permission)?.forEach(item => selected.add(item));
  return ACTIVE_PERMISSION_ORDER.filter(permission => selected.has(permission)) as Permission[];
}
export function hasCompletePermissionTreeSelection(permissions: readonly string[]): boolean {
  const selected = new Set(permissions);
  if (permissions.some(permission => !ACTIVE_PERMISSION_IDS.has(permission))) return false;
  for (const permission of selected) {
    const path = findPermissionPath(PERMISSION_TREE_ROOTS, permission);
    if (!path || !path.slice(0, -1).every(parent => selected.has(parent))) return false;
  }
  return true;
}
export function togglePermissionTreeSelection(current: readonly Permission[], permission: Permission): Permission[] {
  const node = findPermissionNode(PERMISSION_TREE_ROOTS, permission);
  if (!node) return normalizePermissionTreeSelection(current);
  if (!current.includes(permission)) return normalizePermissionTreeSelection([...current, permission]);
  const removed = new Set(collectPermissionSubtree(node));
  return normalizePermissionTreeSelection(current.filter(item => !removed.has(item)));
}

/** Only permissions backed by an implemented, delegable workflow may be assigned to non-manager accounts. */
export function canAssignPermission(permission: string, targetRole?: string): permission is Permission {
  return isKnownPermission(permission) &&
    ACTIVE_PERMISSION_IDS.has(permission) &&
    (!ROLE_RESTRICTED_PERMISSION_IDS[permission] || Boolean(targetRole && ROLE_RESTRICTED_PERMISSION_IDS[permission].includes(targetRole))) &&
    !MANAGER_ONLY_PERMISSIONS.has(permission) &&
    !UNAVAILABLE_PERMISSIONS.has(permission) &&
    !SYSTEM_ONLY_PERMISSIONS.has(permission);
}

export function getPermissionAssignmentRestriction(permission: string, targetRole?: string): 'manager-only' | 'unavailable' | 'system-only' | 'role-restricted' | null {
  if (MANAGER_ONLY_PERMISSIONS.has(permission)) return 'manager-only';
  if (UNAVAILABLE_PERMISSIONS.has(permission)) return 'unavailable';
  if (SYSTEM_ONLY_PERMISSIONS.has(permission)) return 'system-only';
  const roles = ROLE_RESTRICTED_PERMISSION_IDS[permission];
  if (Array.isArray(roles) && (!targetRole || !roles.includes(targetRole))) return 'role-restricted';
  return null;
}

export function hasPermission(user: PermissionSubject, permission: Permission): boolean {
  if (!isKnownPermission(permission)) return false;
  if (user?.role === 'manager') return true;
  // Receptionist accounts must never open the dashboard, including when an
  // older stored account still carries the deprecated role-template grant.
  if (user?.role === 'receptionist' && (permission === 'view_dashboard' || permission === 'access_dashboard_page')) return false;

  // Keep already-stored grants for registry permissions marked legacy, but do
  // not make them assignable in the current permission editor. Policy blocks
  // (manager-only, unavailable, system-only and role-restricted) still apply.
  const legacyStoredGrant = Boolean(
    (permissionRegistry.permissions as Record<string, { legacy?: boolean }>)[permission]?.legacy
  ) && getPermissionAssignmentRestriction(permission, user?.role) === null;
  return (canAssignPermission(permission, user?.role) || legacyStoredGrant) &&
    Boolean(user?.permissions?.includes(permission));
}

/** View only the current debt and installment balances, without granting accounting access. */
export function canViewPatientAccountBalances(user: PermissionSubject): boolean {
  return hasPermission(user, 'view_financial_balance') ||
    hasPermission(user, 'view_patient_payment_balance');
}

const MODULE_ACCESS_PERMISSIONS: Record<string, Permission[]> = {
  dashboard: ['access_dashboard_page'],
  patients: ['access_patients_page'],
  appointments: ['access_appointments_page'],
  treatments: ['access_treatments_page'],
  payments: ['access_payments_page'],
  insurance: ['access_insurance_page'],
  insurance_services: ['access_insurance_services_page'],
  accounting: ['access_accounting_page'],
  staff: ['access_staff_page'],
  inventory: ['access_inventory_page'],
  reports: ['access_reports_page'],
};

/**
 * Every module has a dedicated entry permission. Permissions for searching,
 * reading records, or performing actions inside a module never open that module.
 * The same operation permissions can be reused in nested record sections.
 */
export function canAccessClinicModule(user: PermissionSubject, module: string): boolean {
  if (user?.role === 'manager') return true;
  if (module === 'documents') return canAccessDocumentsModule(user);
  if (module === 'settings') {
    return hasPermission(user, 'access_settings_page') ||
      hasPermission(user, 'manage_features');
  }
  if (module === 'change-password') return Boolean(user);
  const permissions = MODULE_ACCESS_PERMISSIONS[module];
  return Boolean(permissions?.some(permission => hasPermission(user, permission)));
}

/** Clinic-wide activity lists are date-scoped unless the user has explicit all-history access. */
export function filterClinicActivityForUser<T extends { dateJalali: string }>(
  user: PermissionSubject,
  records: T[],
  allHistoryPermission: Permission,
  todayJalali: string,
): T[] {
  if (hasPermission(user, allHistoryPermission)) return records;
  const normalize = (value: string) => String(value || '')
    .replace(/[۰-۹]/g, (digit) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/-/g, '/')
    .trim();
  const today = normalize(todayJalali);
  return records.filter((record) => normalize(record.dateJalali) === today);
}

const PATIENT_RECORD_FIELDS = new Set<keyof Patient>([
  'id',
  'fileNumber',
  'dentalChart',
  'nationalId',
  'firstName',
  'lastName',
  'fatherName',
  'birthDateJalali',
  'gender',
  'phone',
  'mobile',
  'address',
  'organizationName',
  'job',
  'education',
  'maritalStatus',
  'acquaintance',
  'referrer',
  'primaryDoctorId',
  'primaryDoctorName',
  'insuranceNumber',
  'insuranceExpiry',
  'referralLetters',
  'drugAllergies',
  'chronicDiseases',
  'currentMedications',
  'imagingHandedToReception',
  'registrationDateJalali',
  'lastVisitJalali',
  'balance',
  'isActive',
  'notes',
]);

/** Opening a patient record is separate from searching or viewing the patient directory. */
export function canAccessPatientRecords(user: PermissionSubject): boolean {
  return hasPermission(user, 'access_patients_page') &&
    hasPermission(user, 'open_patient_record');
}

export function canViewInsuranceWorklist(user: PermissionSubject): boolean {
  return hasPermission(user, 'view_insurance') ||
    hasPermission(user, 'submit_insurance_claims') ||
    hasPermission(user, 'approve_insurance') ||
    hasPermission(user, 'receive_insurance_payments');
}

export function canViewInsuranceReferralPatients(user: PermissionSubject): boolean {
  return hasPermission(user, 'view_insurance') ||
    hasPermission(user, 'submit_insurance_claims');
}

export function canViewInsuranceReceipts(user: PermissionSubject): boolean {
  return hasPermission(user, 'view_insurance') ||
    hasPermission(user, 'view_accounting') ||
    hasPermission(user, 'approve_insurance') ||
    hasPermission(user, 'receive_insurance_payments');
}

export function canViewHiddenTreatments(user: PermissionSubject): boolean {
  return hasPermission(user, 'view_treatments') && hasPermission(user, 'view_hidden_treatments');
}

export function canManageHiddenTreatments(user: PermissionSubject): boolean {
  return hasPermission(user, 'manage_hidden_treatments');
}

/** Receptionists must not receive hidden or insurance-only treatment rows from the context API. */
export function filterTreatmentsForUser<T extends Pick<TreatmentRecord, 'isHiddenFromReception' | 'isInsuranceOnly' | 'fileNumber'>>(
  user: PermissionSubject,
  records: readonly T[],
  activePatientFileNumber: number | null = null,
): T[] {
  const visible = records.filter(record =>
    (!record.isHiddenFromReception || canViewHiddenTreatments(user)) &&
    (user?.role !== 'receptionist' || (
      record.isInsuranceOnly !== true &&
      (Number.isSafeInteger(activePatientFileNumber)
        ? record.fileNumber === activePatientFileNumber
        : hasPermission(user, 'view_all_treatments'))
    ))
  );
  // Patient records show full visible history; the clinic-wide receptionist feed
  // is deliberately capped at the ten most recent standard treatments.
  return user?.role === 'receptionist' && !Number.isSafeInteger(activePatientFileNumber)
    ? visible.slice(0, 10)
    : visible;
}

export function canManageInstallments(user: PermissionSubject): boolean {
  return hasPermission(user, 'manage_installments') || hasPermission(user, 'create_installment_plans');
}

export function canRecordInstallmentPayment(user: PermissionSubject): boolean {
  return hasPermission(user, 'manage_installments') || hasPermission(user, 'manage_installments_restricted') || hasPermission(user, 'pay_installments');
}

export function canViewAllInstallments(user: PermissionSubject): boolean {
  return hasPermission(user, 'manage_installments') || hasPermission(user, 'view_installments') || hasPermission(user, 'view_all_installments');
}

/** Restricted payment entry receives only the balances required to record a payment. */
export function redactInstallmentPlanForRestrictedPayment(plan: InstallmentPlan, includePaidForDeletion = false): InstallmentPlan {
  const payableInstallments = plan.installments
    .filter((item) => Number.isSafeInteger(item.amount) && Number.isSafeInteger(item.paidAmount) &&
      (item.amount > item.paidAmount || (includePaidForDeletion && item.paidAmount > 0)))
    .map((item) => ({
      id: item.id,
      installmentIndex: item.installmentIndex,
      dueDateJalali: '',
      amount: item.amount,
      paidAmount: item.paidAmount,
      status: (includePaidForDeletion
        ? (item.paidAmount >= item.amount ? 'paid' : item.paidAmount > 0 ? 'partial' : 'unpaid')
        : 'unpaid') as InstallmentPlan['installments'][number]['status'],
    }));
  return {
    id: plan.id,
    planNumber: 0,
    fileNumber: plan.fileNumber,
    patientName: plan.patientName,
    totalAmount: 0,
    downpayment: 0,
    installmentCount: 0,
    firstDueDateJalali: '',
    status: 'active',
    installments: payableInstallments,
    createdBy: '',
    createdAtJalali: '',
  };
}


export type DocumentTemplate = 'treatment_sheet' | 'insurance_report_form' | 'insurance_list' | 'appointment_card';

const DOCUMENT_TEMPLATE_PERMISSION: Record<DocumentTemplate, Permission> = {
  treatment_sheet: 'print_treatments',
  insurance_report_form: 'print_insurance_services',
  insurance_list: 'print_reports',
  appointment_card: 'print_appointments',
};

/** The insurance report exposes patient identity, treatment details and financial shares. */
function canReadInsuranceReportData(user: PermissionSubject): boolean {
  return hasPermission(user, 'view_patients') &&
    hasPermission(user, 'view_insurance') &&
    hasPermission(user, 'view_treatments') &&
    hasPermission(user, 'view_financial_balance');
}

/** Printing requires both a print grant and permission to read the source data. */
export function canPrintDocumentTemplate(user: PermissionSubject, template: DocumentTemplate): boolean {
  if (!hasPermission(user, 'print_documents') || !hasPermission(user, DOCUMENT_TEMPLATE_PERMISSION[template])) return false;
  if (template === 'insurance_list') return hasPermission(user, 'view_insurance');
  if (template === 'insurance_report_form') return canReadInsuranceReportData(user);
  if (template === 'appointment_card') {
    return hasPermission(user, 'view_patients') && hasPermission(user, 'view_appointments');
  }
  return hasPermission(user, 'view_patients') &&
    hasPermission(user, 'view_treatments') &&
    hasPermission(user, 'view_financial_balance');
}

/** Previewing documents is separate from printing and still requires access to the underlying data. */
export function canViewDocumentTemplate(user: PermissionSubject, template: DocumentTemplate): boolean {
  if (canPrintDocumentTemplate(user, template)) return true;
  if (!hasPermission(user, 'view_documents')) return false;
  if (template === 'insurance_list') return hasPermission(user, 'view_insurance');
  if (template === 'insurance_report_form') return canReadInsuranceReportData(user);
  if (template === 'appointment_card') {
    return hasPermission(user, 'view_patients') && hasPermission(user, 'view_appointments');
  }
  return hasPermission(user, 'view_patients') &&
    hasPermission(user, 'view_treatments') &&
    hasPermission(user, 'view_financial_balance');
}

export function canAccessDocumentsModule(user: PermissionSubject): boolean {
  return hasPermission(user, 'access_documents_page');
}


/**
 * Limits patient edits to fields the signed-in user is allowed to access.
 * Hiding a field in the UI is not sufficient: callers can still submit it
 * through the context API, so enforce the same boundary before state changes.
 */
export function filterPatientUpdatesByPermission(
  user: PermissionSubject,
  updates: Partial<Patient>,
): Partial<Patient> {
  const fieldPermissions: Partial<Record<keyof Patient, Permission>> = {
    nationalId: 'view_national_id',
    insuranceNumber: 'view_insurance',
    insuranceExpiry: 'view_insurance',
    referralLetters: 'view_insurance',
    drugAllergies: 'edit_patient_medical_history',
    chronicDiseases: 'edit_patient_medical_history',
    currentMedications: 'edit_patient_medical_history',
    imagingHandedToReception: 'edit_patient_medical_history',
    notes: 'view_treatments',
    dentalChart: 'edit_dental_chart',
  };

  return Object.fromEntries(
    Object.entries(updates).filter(([field]) => {
      if (!PATIENT_RECORD_FIELDS.has(field as keyof Patient)) return false;
      if (field === 'referralLetters') {
        return hasPermission(user, 'create_referral_letters') ||
          hasPermission(user, 'edit_referral_letters') ||
          hasPermission(user, 'delete_referral_letters') ||
          hasPermission(user, 'submit_insurance_claims');
      }
      const requiredPermission = fieldPermissions[field as keyof Patient];
      if (requiredPermission === 'edit_patient_medical_history') {
        return hasPermission(user, 'edit_patient_medical_history');
      }
      if (requiredPermission === 'edit_dental_chart') {
        return hasPermission(user, 'edit_dental_chart');
      }
      return requiredPermission === undefined || hasPermission(user, requiredPermission);
    }),
  ) as Partial<Patient>;
}


/** Remove clinical and insurance fields when creating a patient without the matching access. */
export function filterPatientCreationFieldsByPermission<T extends Partial<Patient>>(
  user: PermissionSubject,
  data: T,
): T {
  const fieldPermissions: Partial<Record<keyof Patient, Permission>> = {
    insuranceNumber: 'view_insurance',
    insuranceExpiry: 'view_insurance',
    dentalChart: 'edit_dental_chart',
    drugAllergies: 'edit_patient_medical_history',
    chronicDiseases: 'edit_patient_medical_history',
    currentMedications: 'edit_patient_medical_history',
    imagingHandedToReception: 'edit_patient_medical_history',
    notes: 'view_treatments',
  };

  return Object.fromEntries(
    Object.entries(data).filter(([field]) => {
      if (!PATIENT_RECORD_FIELDS.has(field as keyof Patient)) return false;
      const requiredPermission = fieldPermissions[field as keyof Patient];
      if (requiredPermission === 'edit_patient_medical_history') {
        return hasPermission(user, 'edit_patient_medical_history');
      }
      if (requiredPermission === 'edit_dental_chart') {
        return hasPermission(user, 'edit_dental_chart');
      }
      return requiredPermission === undefined || hasPermission(user, requiredPermission);
    }),
  ) as T;
}

/** Backup and restore replace the entire clinic dataset and are manager-only. */
export function canManageClinicBackup(user: PermissionSubject): boolean {
  return user?.role === 'manager';
}


/** Remove credentials and patient fields outside the caller's permissions before exposing context data. */
export function sanitizeUserForClient(user: User, includePermissions = true): Omit<User, 'passwordHash'> {
  const { passwordHash: _passwordHash, ...safeUser } = user;
  return includePermissions ? safeUser : { ...safeUser, permissions: [] };
}

export function redactPatientForPermission(user: PermissionSubject, patient: Patient): Patient {
  if (user?.role === 'manager') return patient;

  const canViewPatients = hasPermission(user, 'view_patients') || hasPermission(user, 'edit_patients');
  const canViewInsurance = hasPermission(user, 'view_insurance');
  const canViewReferralLetters = hasPermission(user, 'view_referral_letters') ||
    hasPermission(user, 'create_referral_letters') || hasPermission(user, 'edit_referral_letters') ||
    hasPermission(user, 'delete_referral_letters') || hasPermission(user, 'submit_insurance_claims');
  const canViewTreatmentReferralLimits = hasPermission(user, 'create_treatments') || hasPermission(user, 'edit_treatments');
  const canViewTreatments = hasPermission(user, 'view_treatments');
  const canViewTreatmentSafetyInfo = hasPermission(user, 'view_patient_medical_history') ||
    hasPermission(user, 'edit_patient_medical_history') ||
    hasPermission(user, 'create_treatments') ||
    hasPermission(user, 'edit_treatments');
  const canViewDentalChart = hasPermission(user, 'view_dental_chart') || hasPermission(user, 'edit_dental_chart');
  const canViewNationalId = hasPermission(user, 'view_national_id');
  const canViewFinancialBalance = hasPermission(user, 'view_financial_balance');
  const canViewAppointments = hasPermission(user, 'view_appointments') || hasPermission(user, 'create_appointments') || hasPermission(user, 'edit_appointments') ||
    hasPermission(user, 'cancel_appointments') || hasPermission(user, 'delete_appointments') || hasPermission(user, 'approve_appointments');
  const canViewPatientPaymentBalance = hasPermission(user, 'view_patient_payment_balance');
  const { insuranceNumber: _insuranceNumber, referralLetters: _referralLetters, ...patientRecord } = patient;

  return {
    ...patientRecord,
    nationalId: canViewNationalId ? patient.nationalId : '**********',
    fatherName: canViewPatients ? patient.fatherName : undefined,
    birthDateJalali: canViewPatients ? patient.birthDateJalali : undefined,
    gender: canViewPatients ? patient.gender : '',
    phone: canViewPatients || canViewAppointments ? patient.phone : undefined,
    mobile: canViewPatients || canViewAppointments ? patient.mobile : '',
    address: canViewPatients ? patient.address : undefined,
    job: canViewPatients ? patient.job : undefined,
    education: canViewPatients ? patient.education : undefined,
    maritalStatus: canViewPatients ? patient.maritalStatus : undefined,
    acquaintance: canViewPatients ? patient.acquaintance : undefined,
    referrer: canViewPatients ? patient.referrer : undefined,
    ...(canViewInsurance && patient.insuranceNumber !== undefined ? { insuranceNumber: patient.insuranceNumber } : {}),
    ...(canViewReferralLetters && patient.referralLetters !== undefined
      ? { referralLetters: patient.referralLetters }
      : canViewTreatmentReferralLimits && patient.referralLetters !== undefined
        ? {
            referralLetters: patient.referralLetters.map(letter => ({
              id: letter.id,
              insurerId: letter.insurerId,
              insurerName: letter.insurerName,
              number: letter.number,
              dateJalali: letter.dateJalali,
              franchisePercent: letter.franchisePercent,
              insuranceCapAmount: letter.insuranceCapAmount,
              createdAtJalali: letter.createdAtJalali,
            })),
          }
        : {}),
    insuranceExpiry: canViewInsurance ? patient.insuranceExpiry : undefined,
    drugAllergies: canViewTreatmentSafetyInfo ? patient.drugAllergies : undefined,
    chronicDiseases: canViewTreatmentSafetyInfo ? patient.chronicDiseases : undefined,
    currentMedications: canViewTreatmentSafetyInfo ? patient.currentMedications : undefined,
    imagingHandedToReception: canViewTreatmentSafetyInfo ? patient.imagingHandedToReception : false,
    notes: canViewTreatments ? patient.notes : undefined,
    dentalChart: canViewDentalChart ? patient.dentalChart : undefined,
    balance: canViewFinancialBalance || canViewPatientPaymentBalance ? patient.balance : 0,
    installmentBalance: canViewFinancialBalance || canViewPatientPaymentBalance ? patient.installmentBalance : 0,
  };
}


/** Keep clinic records out of the renderer until the user has a fully authorized session. */
export function exposeRecordsToClient<T>(sessionReady: boolean, records: T[]): T[] {
  return sessionReady ? records : [];
}


/** Schedule-only projection for appointment creation; existing patient identity stays private. */
export function projectAppointmentsForPermission(user: PermissionSubject, appointments: Appointment[]): Appointment[] {
  if (user?.role === 'manager' || hasPermission(user, 'view_appointments')) return appointments;
  const canOperate = ([
    'edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments',
  ] as const).some(permission => hasPermission(user, permission));
  if (canOperate) {
    return appointments.map(appointment => ({
      id: appointment.id,
      fileNumber: appointment.fileNumber,
      patientName: appointment.patientName,
      patientPhone: '',
      doctorId: appointment.doctorId,
      doctorName: appointment.doctorName,
      dateJalali: appointment.dateJalali,
      time: appointment.time,
      durationMinutes: appointment.durationMinutes,
      reason: appointment.reason,
      amount: appointment.amount,
      status: appointment.status,
      followUp: appointment.followUp,
      createdBy: '',
      createdAtJalali: '',
      isDeleted: appointment.isDeleted,
    }));
  }
  if (!hasPermission(user, 'create_appointments')) return [];
  return appointments.map(appointment => ({
    ...appointment,
    fileNumber: undefined,
    patientName: '',
    patientPhone: '',
    reason: '',
    amount: undefined,
    followUp: undefined,
    followUpBy: undefined,
    createdBy: '',
    cancelReason: undefined,
  }));
}

/** Payroll readers receive only employee/doctor discount deductions, never patient receipts. */
export function filterPayrollDiscountPayments(user: PermissionSubject, payments: PaymentRecord[]): PaymentRecord[] {
  if (user?.role === 'manager') return payments;

  const canViewStaffPayroll = ([
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ] as const).some(permission => hasPermission(user, permission));
  const canSettleDoctors = hasPermission(user, 'settle_doctors');
  if (!canViewStaffPayroll && !canSettleDoctors) return [];

  return payments
    .filter(payment => payment.discount > 0 && (
      canViewStaffPayroll
        ? (payment.discountCategory === 'employee' || payment.discountCategory === 'doctor' || !payment.discountCategory)
        : (payment.discountCategory === 'doctor' || !payment.discountCategory)
    ))
    .map(payment => ({
      id: payment.id,
      receiptNumber: 0,
      fileNumber: 0,
      patientName: '',
      grossAmount: 0,
      discount: payment.discount,
      discountReason: undefined,
      discountCategory: payment.discountCategory,
      discountDoctorId: payment.discountDoctorId,
      discountEmployeeId: canViewStaffPayroll ? payment.discountEmployeeId : undefined,
      discountEmployeeName: undefined,
      discountDeductFromSalary: canViewStaffPayroll ? payment.discountDeductFromSalary : undefined,
      netAmount: 0,
      cashAmount: 0,
      cardAmount: 0,
      paymentMethod: '',
      trackingNumber: undefined,
      dateJalali: payment.dateJalali,
      time: '',
      notes: undefined,
      createdBy: '',
    }));
}

/** Apply the same daily-payment and payroll-deduction projection used by Main IPC. */
export function projectPaymentRecordsForPermission(
  user: PermissionSubject,
  payments: PaymentRecord[],
  todayJalali: string,
  activePatientFileNumber: number | null = null,
): PaymentRecord[] {
  if (user?.role === 'receptionist') {
    if (!hasPermission(user, 'view_payments') || !hasPermission(user, 'view_patient_payment_balance')) return [];
    if (Number.isSafeInteger(activePatientFileNumber)) {
      return payments.filter(payment => payment.fileNumber === activePatientFileNumber);
    }
    // With no patient selected, show only the ten newest clinic receipts.
    return hasPermission(user, 'view_all_payments') ? payments.slice(0, 10) : [];
  }
  const canViewAll = user?.role === 'manager' ||
    hasPermission(user, 'view_all_payments') ||
    hasPermission(user, 'view_accounting');
  if (canViewAll) return payments;

  const canViewToday = hasPermission(user, 'view_payments') || hasPermission(user, 'edit_payments') ||
    hasPermission(user, 'delete_payments') || hasPermission(user, 'approve_payments');
  const payrollDeductions = filterPayrollDiscountPayments(user, payments);
  if (!canViewToday) return payrollDeductions;

  const normalize = (value: string) => String(value || '')
    .replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit)))
    .replace(/-/g, '/')
    .trim();
  const today = normalize(todayJalali);
  return [
    ...payments.filter(payment => normalize(payment.dateJalali) === today),
    ...payrollDeductions.filter(payment => normalize(payment.dateJalali) !== today),
  ];
}

/** Hide treatment amounts from users who can see clinical care but not financial balances. */
export function redactTreatmentForPermission(user: PermissionSubject, treatment: TreatmentRecord): TreatmentRecord {
  const safe: TreatmentRecord = { ...treatment };
  if (!canViewHiddenTreatments(user)) {
    delete safe.isHiddenFromReception;
  }
  if (!hasPermission(user, 'view_treatments') || !hasPermission(user, 'view_insurance_only_treatments')) delete safe.isInsuranceOnly;
  if (hasPermission(user, 'view_financial_balance')) return safe;
  for (const field of [
    'referralInsuranceCapAmount', 'referralInsuranceUsedBefore',
    'referralInsuranceRemainingBefore', 'insuranceShareBeforeCap',
    'referralCapExcessToPatient', 'referralCapOverrunConfirmed',
  ] as const) delete safe[field];
  return {
    ...safe,
    grossAmount: 0,
    insuranceShare: 0,
    patientShare: 0,
    discount: 0,
    discountReason: undefined,
    netPayable: 0,
    isFullySettled: undefined,
  };
}

/** Payroll approval does not by itself grant access to the staff directory or bank details. */
export function redactStaffForPermission(user: PermissionSubject, staff: Staff): Staff {
  if (user?.role === 'manager') return staff;

  const canViewPayroll = hasPermission(user, 'view_payroll') ||
    hasPermission(user, 'manage_payroll_adjustments') ||
    hasPermission(user, 'create_payroll_payments') ||
    hasPermission(user, 'edit_payroll') ||
    hasPermission(user, 'approve_payroll') ||
    (hasPermission(user, 'settle_doctors') && staff.role === 'doctor');
  const canManageStaff = hasPermission(user, 'manage_staff');
  const canViewContact = hasPermission(user, 'view_staff') || hasPermission(user, 'edit_staff') || canManageStaff;
  const canViewBankInfo = hasPermission(user, 'view_payroll') || hasPermission(user, 'edit_payroll') ||
    (hasPermission(user, 'settle_doctors') && staff.role === 'doctor');

  return {
    ...staff,
    nationalId: hasPermission(user, 'view_national_id') ? staff.nationalId : '',
    phone: canViewContact ? staff.phone : '',
    notes: canManageStaff ? staff.notes : undefined,
    payModel: canViewPayroll ? staff.payModel : 'fixed',
    baseRate: canViewPayroll ? staff.baseRate : 0,
    overtimeRate: canViewPayroll ? staff.overtimeRate : undefined,
    doctorCommissionRate: canViewPayroll ? staff.doctorCommissionRate : undefined,
    doctorCommissionRates: canViewPayroll ? staff.doctorCommissionRates : undefined,
    doctorCommissionRateHistory: canViewPayroll ? staff.doctorCommissionRateHistory : undefined,
    insuranceCommissionBasis: canViewPayroll ? staff.insuranceCommissionBasis : undefined,
    doctorCommissionSchedules: canViewPayroll ? staff.doctorCommissionSchedules : undefined,
    bankInfo: canViewBankInfo ? staff.bankInfo : undefined,
    payrollAdjustments: canViewPayroll ? staff.payrollAdjustments : undefined,
    payrollPayments: canViewPayroll ? staff.payrollPayments : undefined,
  };
}

/** Whether the signed-in workflow needs any purpose-limited staff projection. */
export function canReadStaffCollection(user: PermissionSubject): boolean {
  if (user?.role === 'manager') return true;
  const permissions: Permission[] = [
    'view_staff', 'manage_staff', 'edit_staff', 'delete_staff',
    'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts',
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
    'settle_doctors',
    'select_doctors', 'select_assistants',
    'create_patients', 'edit_patients',
    'view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments',
    'delete_appointments', 'approve_appointments',
    'view_treatments', 'view_all_treatments', 'create_treatments', 'edit_treatments',
    'view_insurance_only_treatments', 'create_insurance_only_treatments', 'edit_insurance_only_treatments',
    'view_reports', 'manage_discounts',
  ];
  return permissions.some(permission => hasPermission(user, permission));
}

/**
 * Operational selectors receive only the provider/employee names required by
 * their workflow. A staff-directory grant is separate and is the only way to
 * receive the complete personnel roster.
 */
export function filterStaffListForPermission(user: PermissionSubject, staff: Staff[]): Staff[] {
  if (!canReadStaffCollection(user)) return [];
  if (user?.role === 'manager') return staff;

  const hasAny = (permissions: Permission[]) => permissions.some(permission => hasPermission(user, permission));
  const canViewDirectory = hasAny(['view_staff', 'manage_staff', 'edit_staff', 'delete_staff']);
  const canViewAllPayroll = hasAny([
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ]);
  const canSettleDoctors = hasPermission(user, 'settle_doctors');
  const canViewShiftRoster = hasAny([
    'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts',
  ]);
  const canSelectDoctors = hasAny([
    'select_doctors', 'create_patients', 'edit_patients',
    'view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments',
    'delete_appointments', 'approve_appointments',
    'view_treatments', 'view_all_treatments', 'create_treatments', 'edit_treatments',
    'view_insurance_only_treatments', 'create_insurance_only_treatments', 'edit_insurance_only_treatments',
    'view_reports',
  ]) || canSettleDoctors;
  const canSelectAssistants = hasAny([
    'select_assistants', 'view_treatments', 'view_all_treatments', 'create_treatments', 'edit_treatments',
  ]);
  const canSelectDiscountRecipients = hasPermission(user, 'manage_discounts');

  const visible = staff.filter(member =>
    canViewDirectory ||
    canViewAllPayroll ||
    (canViewShiftRoster && (member.role === 'doctor' || member.role === 'assistant')) ||
    (member.role === 'doctor' && canSelectDoctors && member.status === 'active') ||
    (member.role === 'assistant' && canSelectAssistants && member.status === 'active') ||
    (member.role !== 'doctor' && canSelectDiscountRecipients && member.status === 'active')
  );

  return visible.map(member => {
    if (canViewDirectory || canViewAllPayroll || (canSettleDoctors && member.role === 'doctor')) {
      return redactStaffForPermission(user, member);
    }

    // Selector-only projection deliberately omits contact, national ID, payroll,
    // bank details, HR notes, commission configuration and personal history.
    return {
      id: member.id,
      fullName: member.fullName,
      nationalId: '',
      phone: '',
      role: member.role,
      payModel: 'fixed',
      baseRate: 0,
      status: member.status,
      startDateJalali: '',
    };
  });
}
 
/** Payroll calculations need shift hours and attendance, not the clinical roster details. */
export function canReadPayrollShiftData(user: PermissionSubject): boolean {
  return ([
    'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments',
    'edit_payroll', 'approve_payroll',
  ] as const).some(permission => hasPermission(user, permission));
}

/** Redact doctor assignment and HR notes when shifts are read only for payroll calculations. */
export function redactShiftForPayroll(user: PermissionSubject, shift: StaffShift): StaffShift {
  if (user?.role === 'manager' || ([
    'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts',
  ] as const).some(permission => hasPermission(user, permission))) return shift;
  return {
    ...shift,
    doctorIds: [],
    doctorNames: [],
    createdBy: '',
    notes: undefined,
  };
}

