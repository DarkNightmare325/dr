import type { Permission, User } from '../types';

type PermissionSubject = Pick<User, 'role' | 'permissions'> | null | undefined;

export function hasPermission(user: PermissionSubject, permission: Permission): boolean {
  return user?.role === 'manager' || Boolean(user?.permissions?.includes(permission));
}

export function canManageInstallments(user: PermissionSubject): boolean {
  return user?.role === 'manager' || user?.role === 'accountant' ||
    user?.role === 'tech_admin' || hasPermission(user, 'manage_installments');
}

export function canRecordInstallmentPayment(user: PermissionSubject): boolean {
  return canManageInstallments(user) || hasPermission(user, 'manage_installments_restricted');
}
