'use strict';

const permissionRegistry = require('../shared/permission-registry.json');
const ALL_PERMISSION_IDS = new Set(Object.keys(permissionRegistry.permissions));

const KEY_PERMISSIONS = Object.freeze({
  patients: { read: ['view_patients', 'view_all_patients', 'view_financial_balance', 'view_payments', 'view_accounting', 'view_national_id', 'view_insurance', 'manage_tariffs', 'submit_insurance_claims', 'create_patients', 'edit_patients'], write: ['create_patients', 'edit_patients', 'delete_patients', 'create_payments', 'edit_payments', 'create_treatments', 'delete_treatments', 'edit_treatment_financials', 'manage_tariffs', 'submit_insurance_claims', 'create_installment_plans', 'manage_installments', 'manage_installments_restricted', 'pay_installments', 'void_installment_plans'] },
  appointments: { read: ['view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments'], write: ['create_appointments', 'edit_appointments', 'cancel_appointments'] },
  treatments: { read: ['view_treatments', 'view_all_treatments', 'view_hidden_treatments', 'manage_hidden_treatments', 'view_insurance_only_treatments', 'view_accounting'], write: ['create_treatments', 'create_insurance_only_treatments', 'edit_treatments', 'edit_treatment_financials', 'delete_treatments', 'edit_insurance_only_treatments', 'manage_hidden_treatments'] },
  payments: { read: ['view_payments', 'view_all_payments', 'view_accounting'], write: ['create_payments', 'edit_payments', 'manage_discounts', 'manage_payroll_adjustments'] },
  installment_plans: { read: ['view_all_installments', 'manage_installments'], write: ['create_installment_plans', 'manage_installments', 'manage_installments_restricted', 'pay_installments', 'void_installment_plans'] },
  insurers: { read: ['view_insurance', 'submit_insurance_claims', 'receive_insurance_payments', 'manage_tariffs', 'view_accounting'], write: ['manage_tariffs'] },
  tariffs: { read: ['view_insurance', 'manage_tariffs', 'view_accounting'], write: ['manage_tariffs'] },
  claims: { read: ['view_insurance', 'submit_insurance_claims', 'receive_insurance_payments', 'manage_tariffs', 'view_accounting'], write: ['create_treatments', 'submit_insurance_claims', 'receive_insurance_payments', 'manage_tariffs'] },
  insurance_receipts: { read: ['view_insurance', 'manage_tariffs', 'receive_insurance_payments', 'view_accounting', 'settle_doctors'], write: ['receive_insurance_payments', 'manage_tariffs'] },
  expenses: { read: ['view_accounting', 'manage_expenses'], write: ['manage_expenses'] },
  staff: { read: ['view_staff', 'manage_staff', 'settle_doctors', 'view_accounting'], write: ['manage_staff', 'manage_payroll_adjustments'] },
  shifts: { read: ['view_staff', 'manage_shifts', 'settle_doctors'], write: ['manage_shifts'] },
  doctor_commission_payments: { read: ['settle_doctors', 'view_accounting'], write: ['settle_doctors'] },
  inventory: { read: ['view_inventory', 'manage_inventory', 'view_accounting'], write: ['manage_inventory'] },
  inventory_tx: { read: ['view_inventory', 'manage_inventory', 'view_accounting'], write: ['manage_inventory'] },
  features: { read: ['manage_features'], write: ['manage_features'] },
  audit: { read: ['view_audit'], write: [], allowAuthenticatedWrite: true },
  options: { read: [], write: ['manage_settings'], allowAuthenticatedRead: true },
  workday: { read: ['view_dashboard'], write: ['close_workday'] },
  identity: { read: [], write: [], allowAuthenticatedRead: true },
  users: { read: [], write: [], allowAuthenticatedRead: true },
});

function hasKeyPermission(session, key, operation) {
  if (!session || !Array.isArray(session.permissions)) return false;
  if (session.role === 'manager') return true;
  if (session.role === 'software_support') return key === 'users' && operation === 'read';
  if (key === 'identity') return operation === 'read' || (operation === 'write' && session.permissions.includes('manage_settings'));
  if (key === 'users') return operation === 'read';
  const rule = KEY_PERMISSIONS[key];
  if (!rule) return false;
  const permissions = rule[operation];
  if (!Array.isArray(permissions)) return false;
  const explicitAuthenticatedAccess = operation === 'read'
    ? rule.allowAuthenticatedRead === true
    : rule.allowAuthenticatedWrite === true;
  if (explicitAuthenticatedAccess) return true;
  return permissions.length > 0 && permissions.some(permission =>
    ALL_PERMISSION_IDS.has(permission) && session.permissions.includes(permission));
}

module.exports = { KEY_PERMISSIONS, hasKeyPermission };
