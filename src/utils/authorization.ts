import type { Permission, User } from '../types';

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
