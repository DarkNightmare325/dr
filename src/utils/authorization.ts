import type { Permission, Patient, User } from '../types';

type PermissionSubject = Pick<User, 'role' | 'permissions'> | null | undefined;

export function hasPermission(user: PermissionSubject, permission: Permission): boolean {
  return user?.role === 'manager' || Boolean(user?.permissions?.includes(permission));
}

export function canManageInstallments(user: PermissionSubject): boolean {
  return user?.role === 'manager' || user?.role === 'accountant' ||
    hasPermission(user, 'manage_installments');
}

export function canRecordInstallmentPayment(user: PermissionSubject): boolean {
  return canManageInstallments(user) || hasPermission(user, 'manage_installments_restricted');
}


export type DocumentTemplate = 'treatment_sheet' | 'insurance_list' | 'appointment_card';

const DOCUMENT_TEMPLATE_PERMISSION: Record<DocumentTemplate, Permission> = {
  treatment_sheet: 'view_treatments',
  insurance_list: 'view_insurance',
  appointment_card: 'view_appointments',
};

/** Printing is not a substitute for permission to read the underlying patient data. */
export function canPrintDocumentTemplate(user: PermissionSubject, template: DocumentTemplate): boolean {
  return hasPermission(user, 'print_documents') &&
    hasPermission(user, 'view_patients') &&
    hasPermission(user, DOCUMENT_TEMPLATE_PERMISSION[template]) &&
    (template !== 'treatment_sheet' || hasPermission(user, 'view_financial_balance'));
}

export function canAccessDocumentsModule(user: PermissionSubject): boolean {
  return (['treatment_sheet', 'insurance_list', 'appointment_card'] as const)
    .some((template) => canPrintDocumentTemplate(user, template));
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
    insuranceType: 'view_insurance',
    insuranceNumber: 'view_insurance',
    insuranceExpiry: 'view_insurance',
    drugAllergies: 'view_treatments',
    chronicDiseases: 'view_treatments',
    currentMedications: 'view_treatments',
    imagingHandedToReception: 'view_treatments',
    notes: 'view_treatments',
  };

  return Object.fromEntries(
    Object.entries(updates).filter(([field]) => {
      const requiredPermission = fieldPermissions[field as keyof Patient];
      return requiredPermission === undefined || hasPermission(user, requiredPermission);
    }),
  ) as Partial<Patient>;
}


/** Remove clinical and insurance fields when creating a patient without the matching access. */
export function filterPatientCreationFieldsByPermission(
  user: PermissionSubject,
  data: Partial<Patient>,
): Partial<Patient> {
  const fieldPermissions: Partial<Record<keyof Patient, Permission>> = {
    insuranceType: 'view_insurance',
    insuranceNumber: 'view_insurance',
    insuranceExpiry: 'view_insurance',
    drugAllergies: 'view_treatments',
    chronicDiseases: 'view_treatments',
    currentMedications: 'view_treatments',
    imagingHandedToReception: 'view_treatments',
    notes: 'view_treatments',
  };

  return Object.fromEntries(
    Object.entries(data).filter(([field]) => {
      const requiredPermission = fieldPermissions[field as keyof Patient];
      return requiredPermission === undefined || hasPermission(user, requiredPermission);
    }),
  ) as Partial<Patient>;
}

/** Backup and restore replace the entire clinic dataset and are manager-only. */
export function canManageClinicBackup(user: PermissionSubject): boolean {
  return user?.role === 'manager';
}
