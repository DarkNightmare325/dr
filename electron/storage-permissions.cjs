'use strict';

const permissionRegistry = require('../shared/permission-registry.json');
const ALL_PERMISSION_IDS = new Set(Object.keys(permissionRegistry.permissions));

const KEY_PERMISSIONS = Object.freeze({
  patients: { read: [], write: [] },
  appointments: { read: ['view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments'], write: ['create_appointments', 'edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments'] },
  treatments: { read: [], write: [] },
  payments: { read: ['view_payments', 'view_all_payments', 'view_accounting', 'edit_payments', 'delete_payments', 'approve_payments', 'view_payroll', 'settle_doctors', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'], write: ['create_payments', 'create_zero_discount_receipts', 'edit_payments', 'delete_payments', 'approve_payments', 'manage_discounts', 'approve_payroll'] },
  installment_plans: { read: ['view_all_installments', 'view_installments', 'manage_installments', 'delete_payments'], write: ['create_installment_plans', 'edit_installment_plans', 'manage_installments', 'manage_installments_restricted', 'pay_installments', 'delete_payments', 'void_installment_plans', 'approve_installments'] },
  insurers: { read: ['view_insurance', 'submit_insurance_claims', 'receive_insurance_payments', 'manage_tariffs', 'view_tariffs', 'create_insurance', 'edit_insurance', 'delete_insurance', 'approve_insurance', 'view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs', 'create_treatments', 'edit_treatments', 'create_referral_letters'], write: ['create_insurance', 'edit_insurance', 'delete_insurance', 'approve_insurance'] },
  tariffs: { read: ['view_tariffs', 'view_insurance', 'view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services', 'manage_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs'], write: ['manage_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services'] },
  claims: { read: ['view_insurance', 'submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments', 'create_treatments'], write: ['create_treatments', 'submit_insurance_claims', 'receive_insurance_payments', 'approve_insurance'] },
  insurance_receipts: { read: ['view_insurance', 'approve_insurance', 'receive_insurance_payments', 'view_accounting', 'settle_doctors', 'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'], write: ['receive_insurance_payments'] },
  expenses: { read: ['view_accounting', 'manage_expenses', 'view_expenses', 'edit_expenses', 'delete_expenses', 'approve_expenses'], write: ['manage_expenses', 'create_expenses', 'edit_expenses', 'delete_expenses', 'approve_expenses', 'create_payroll_payments', 'settle_doctors'] },
  staff: { read: ['view_staff', 'manage_staff', 'edit_staff', 'delete_staff', 'view_shifts', 'create_shifts', 'edit_shifts', 'manage_shifts', 'delete_shifts', 'approve_shifts', 'settle_doctors', 'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'], write: ['manage_staff', 'create_staff', 'edit_staff', 'delete_staff', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'] },
  shifts: { read: ['view_shifts', 'manage_shifts', 'create_shifts', 'edit_shifts', 'delete_shifts', 'approve_shifts', 'view_payroll', 'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'], write: ['manage_shifts', 'create_shifts', 'edit_shifts', 'delete_shifts', 'approve_shifts'] },
  doctor_commission_payments: { read: ['settle_doctors', 'view_payroll'], write: ['settle_doctors', 'create_payroll_payments', 'edit_payroll', 'approve_payroll'] },
  doctor_payroll_payments: { read: ['view_payroll', 'settle_doctors', 'create_payroll_payments', 'edit_payroll', 'approve_payroll', 'manage_payroll_adjustments'], write: ['create_payroll_payments', 'settle_doctors'] },
  inventory: { read: ['view_inventory', 'manage_inventory', 'export_inventory', 'create_inventory_items', 'edit_inventory_items', 'delete_inventory_items', 'adjust_inventory'], write: ['manage_inventory', 'create_inventory_items', 'edit_inventory_items', 'delete_inventory_items', 'adjust_inventory'] },
  inventory_tx: { read: ['view_inventory_transactions', 'manage_inventory', 'adjust_inventory'], write: ['manage_inventory', 'adjust_inventory'] },
  features: { read: ['manage_features'], write: ['manage_features'], allowAuthenticatedRead: true },
  audit: { read: ['view_audit', 'export_audit'], write: ['record_audit_events'], allowAuthenticatedWrite: true },
  options: { read: [], write: ['manage_settings'], allowAuthenticatedRead: true },
  workday: { read: ['view_dashboard', 'close_workday', 'reopen_workday', 'create_treatments'], write: ['close_workday', 'reopen_workday'], allowAuthenticatedRead: true },
  identity: { read: [], write: ['manage_settings'], allowAuthenticatedRead: true },
  users: { read: ['view_users'], write: [] },
});


/**
 * Form-level CRUD policy. A storage key represents a form/data collection;
 * each operation is authorized independently instead of treating every write
 * as a generic module write.
 */
const FORM_OPERATION_PERMISSIONS = Object.freeze({
  patients: {
    read: ['view_patients'], create: ['create_patients'],
    update: ['edit_patients', 'edit_patient_medical_history', 'edit_dental_chart',
      'create_referral_letters', 'edit_referral_letters', 'delete_referral_letters', 'create_treatments'],
    delete: ['delete_patients'],
  },
  appointments: {
    read: ['view_appointments'], create: ['create_appointments'],
    update: ['edit_appointments', 'cancel_appointments', 'approve_appointments'],
    delete: ['delete_appointments', 'cancel_appointments'],
  },
  treatments: {
    read: ['view_treatments'], create: ['create_treatments', 'create_insurance_only_treatments'],
    update: ['edit_treatments', 'edit_insurance_only_treatments', 'edit_treatment_financials', 'manage_hidden_treatments'],
    delete: ['delete_treatments'],
  },
  payments: {
    read: ['view_payments'], create: ['create_payments', 'pay_installments', 'create_installment_plans'],
    update: ['edit_payments'], delete: ['delete_payments'],
  },
  installment_plans: {
    read: ['view_patient_installments', 'view_all_installments'],
    create: ['create_installment_plans'],
    update: ['edit_installment_plans', 'pay_installments', 'manage_installments_restricted', 'manage_installments'],
    delete: ['void_installment_plans'],
  },
  insurers: {
    read: ['view_insurance'], create: ['create_insurance'],
    update: ['edit_insurance'], delete: ['delete_insurance'],
  },
  tariffs: {
    read: ['view_tariffs'], create: ['create_tariffs', 'manage_tariffs'],
    update: ['edit_tariffs', 'manage_tariffs'],
    delete: ['delete_tariffs', 'manage_tariffs'],
  },
  claims: {
    read: ['view_insurance', 'submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments', 'create_treatments'],
    create: ['submit_insurance_claims'],
    update: ['submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments'],
    delete: [],
  },
  insurance_receipts: {
    read: ['view_insurance', 'receive_insurance_payments'],
    create: ['receive_insurance_payments'], update: [], delete: [],
  },
  expenses: {
    read: ['view_expenses', 'view_accounting'],
    create: ['create_expenses', 'manage_expenses', 'create_payroll_payments', 'settle_doctors'],
    update: [], delete: [],
  },
  staff: {
    read: ['view_staff', 'manage_staff'], create: ['create_staff', 'manage_staff'],
    update: ['edit_staff', 'manage_staff', 'edit_payroll', 'manage_payroll_adjustments'],
    delete: ['delete_staff', 'manage_staff'],
  },
  shifts: {
    read: ['view_shifts', 'manage_shifts'], create: ['create_shifts', 'manage_shifts'],
    update: ['edit_shifts', 'manage_shifts', 'approve_shifts'],
    delete: ['delete_shifts', 'manage_shifts'],
  },
  doctor_commission_payments: {
    read: ['view_payroll', 'settle_doctors'], create: ['settle_doctors'],
    update: ['settle_doctors', 'edit_payroll'], delete: ['manage_payroll_adjustments'],
  },
  doctor_payroll_payments: {
    read: ['view_payroll'], create: ['create_payroll_payments'],
    update: ['edit_payroll'], delete: ['manage_payroll_adjustments'],
  },
  inventory: {
    read: ['view_inventory'], create: ['create_inventory_items', 'manage_inventory'],
    update: ['edit_inventory_items', 'adjust_inventory', 'manage_inventory'],
    delete: ['delete_inventory_items', 'manage_inventory'],
  },
  inventory_tx: {
    read: ['view_inventory_transactions'], create: ['adjust_inventory', 'manage_inventory'],
    update: ['adjust_inventory', 'manage_inventory'], delete: [],
  },
  users: {
    read: ['view_users'], create: ['create_users'], update: ['edit_users'], delete: ['deactivate_users'],
  },
});

function parseStoredValue(value) {
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function comparableFormValue(key, value) {
  const parsed = parseStoredValue(value);
  if (key === 'patients' && Array.isArray(parsed)) {
    return parsed.map(patient => {
      const { balance, installmentBalance, lastVisitJalali, ...userFields } = patient || {};
      return userFields;
    }).sort((a, b) => String(a.id ?? a.fileNumber).localeCompare(String(b.id ?? b.fileNumber)));
  }
  if (Array.isArray(parsed)) {
    return [...parsed].sort((a, b) => String(a?.id ?? a?.fileNumber ?? '').localeCompare(String(b?.id ?? b?.fileNumber ?? '')));
  }
  return parsed;
}

function isSoftDeleteTransition(key, previous, next) {
  if (!previous || !next) return false;
  if (key === 'appointments') return previous.isDeleted !== true && next.isDeleted === true;
  if (key === 'installment_plans') return previous.status !== 'voided' && next.status === 'voided';
  if (['insurers', 'tariffs', 'inventory', 'users'].includes(key)) {
    return previous.isActive !== false && next.isActive === false;
  }
  if (key === 'staff') {
    return (previous.status === 'active' || previous.isActive === true) &&
      (next.status === 'inactive' || next.isActive === false);
  }
  return false;
}

/**
 * Distinguishes intentional record changes from renderer projections.
 * Omitted rows are tagged separately: the collection-specific Main-process
 * merger decides whether the caller may remove them or whether they are merely
 * outside that caller's visibility scope.
 */
function getFormChangeEvents(key, previousValue, nextValue) {
  const before = parseStoredValue(previousValue);
  const after = parseStoredValue(nextValue);
  if (JSON.stringify(comparableFormValue(key, before)) === JSON.stringify(comparableFormValue(key, after))) return [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const idOf = (row, index) => row?.id !== undefined ? 'id:' + String(row.id)
      : row?.fileNumber !== undefined ? 'file:' + String(row.fileNumber)
        : 'index:' + String(index);
    const oldRows = new Map(before.map((row, index) => [idOf(row, index), row]));
    const newRows = new Map(after.map((row, index) => [idOf(row, index), row]));
    if (oldRows.size !== before.length || newRows.size !== after.length) {
      throw new Error('شناسه رکوردهای فرم «' + key + '» تکراری است؛ ذخیره‌سازی متوقف شد.');
    }
    const events = [];
    for (const [id, row] of newRows) {
      const previous = oldRows.get(id);
      if (!oldRows.has(id)) {
        events.push({ operation: 'create', source: 'record', record: row });
      } else if (JSON.stringify(row) !== JSON.stringify(previous)) {
        events.push({
          operation: isSoftDeleteTransition(key, previous, row) ? 'delete' : 'update',
          source: 'record',
          record: row,
          previous,
        });
      }
    }
    for (const [id, row] of oldRows) {
      if (!newRows.has(id)) events.push({ operation: 'delete', source: 'omitted', record: row });
    }
    return events;
  }
  return [{ operation: 'update', source: 'value', record: after, previous: before }];
}

function getFormChangeOperations(key, previousValue, nextValue) {
  return [...new Set(getFormChangeEvents(key, previousValue, nextValue).map(event => event.operation))];
}

function hasFormOperationPermission(session, key, operation, record) {
  if (!session || !Array.isArray(session.permissions)) return false;
  if (session.role === 'manager') return true;
  let candidates = FORM_OPERATION_PERMISSIONS[key]?.[operation];
  if (key === 'payments' && operation === 'create') {
    if (record?.installmentPaymentKind === 'installment') {
      candidates = ['pay_installments', 'manage_installments_restricted', 'manage_installments'];
    } else if (record?.installmentPaymentKind === 'downpayment') {
      candidates = ['create_installment_plans', 'manage_installments'];
    } else {
      candidates = ['create_payments'];
    }
  }
  if (!Array.isArray(candidates)) return hasKeyPermission(session, key, 'write');
  return candidates.some(permission =>
    ALL_PERMISSION_IDS.has(permission) && session.permissions.includes(permission));
}

function hasPatientReadPermission(session) {
  if (session?.role === 'manager') return true;
  const permissions = new Set(session?.permissions || []);
  if (permissions.has('access_treatments_page') &&
      (['create_treatments', 'edit_treatments', 'delete_treatments'].some(permission => permissions.has(permission)) ||
        (permissions.has('edit_treatment_financials') && permissions.has('view_financial_balance')))) return true;
  if (!permissions.has('access_patients_page')) return false;
  if (permissions.has('create_patients') || permissions.has('open_patient_record')) return true;
  // Collection reads support search and directory display. Opening a record is
  // a separate action and must not by itself enumerate every patient row.
  const paymentActionLookup = permissions.has('access_payments_page') &&
    ['edit_payments', 'delete_payments'].some(permission => permissions.has(permission));
  return paymentActionLookup ||
    (permissions.has('view_patients') &&
      ['view_patient_search', 'view_patient_list'].some(permission => permissions.has(permission))) ||
    ['edit_patients', 'delete_patients'].some(permission => permissions.has(permission));
}

function hasPatientWritePermission(session) {
  if (session?.role === 'manager') return true;
  const p = new Set(session?.permissions || []);
  if (!p.has('access_patients_page')) return false;
  if (p.has('create_patients')) return true;
  if (p.has('delete_patients')) return true;

  const demographics = p.has('edit_patients');
  if (demographics) return true;
  if (!hasPatientRecordContext(session)) return false;

  const medicalHistory = p.has('edit_patient_medical_history');
  const dentalChart = p.has('view_dental_chart') && p.has('edit_dental_chart');
  const treatments = p.has('view_treatments') &&
    (p.has('edit_treatments') || p.has('delete_treatments') ||
      (p.has('view_financial_balance') && p.has('edit_treatment_financials')) ||
      (p.has('view_hidden_treatments') && p.has('manage_hidden_treatments')));
  const insuranceOnlyTreatments = p.has('view_insurance_only_treatments') && p.has('edit_insurance_only_treatments');
  const payments = p.has('view_payments') && (p.has('edit_payments') || p.has('delete_payments'));
  const referralWorkflow = ['create_referral_letters', 'edit_referral_letters', 'delete_referral_letters',
    'submit_insurance_claims'].some(permission => p.has(permission));
  return demographics || medicalHistory || dentalChart || treatments || insuranceOnlyTreatments || payments || referralWorkflow;
}
function hasPatientRecordContext(session) {
  if (session?.role === 'manager') return true;
  const p = new Set(session?.permissions || []);
  return p.has('access_patients_page') && p.has('open_patient_record');
}

function hasTreatmentReadPermission(session) {
  if (session?.role === 'manager') return true;
  const permissions = new Set(session?.permissions || []);
  if (permissions.has('view_insurance_only_treatments')) return true;
  if (!hasPatientRecordContext(session)) return false;
  return permissions.has('view_treatments') ||
    permissions.has('edit_treatments') || permissions.has('delete_treatments') ||
    (permissions.has('edit_treatment_financials') && permissions.has('view_financial_balance'));
}

function hasTreatmentWritePermission(session) {
  if (session?.role === 'manager') return true;
  const p = new Set(session?.permissions || []);
  if (p.has('create_treatments') || p.has('create_insurance_only_treatments') || p.has('delete_treatments')) return true;
  if (!hasPatientRecordContext(session)) return p.has('edit_insurance_only_treatments');
  const standardView = p.has('view_treatments');
  return (standardView && (p.has('edit_treatments') || p.has('delete_treatments'))) ||
    (standardView && p.has('view_financial_balance') && p.has('edit_treatment_financials')) ||
    (standardView && p.has('view_hidden_treatments') && p.has('manage_hidden_treatments')) ||
    (p.has('view_insurance_only_treatments') && p.has('edit_insurance_only_treatments'));
}

function hasAppointmentsReadPermission(session) {
  if (session?.role === 'manager') return true;
  const permissions = new Set(session?.permissions || []);
  return permissions.has('view_appointments') &&
    (hasPatientRecordContext(session) || permissions.has('access_appointments_page'));
}

function hasAppointmentsWritePermission(session) {
  if (session?.role === 'manager') return true;
  const permissions = new Set(session?.permissions || []);
  return permissions.has('access_appointments_page') &&
    ['create_appointments', 'edit_appointments', 'cancel_appointments', 'delete_appointments', 'approve_appointments']
      .some(permission => permissions.has(permission));
}

function hasPaymentsReadPermission(session) {
  if (session?.role === 'manager') return true;
  const permissions = new Set(session?.permissions || []);
  const patientSectionRead = hasPatientRecordContext(session) && permissions.has('view_payments');
  const paymentsModuleRead = permissions.has('access_payments_page') && permissions.has('view_payments');
  const paymentsActionRead = permissions.has('access_payments_page') &&
    ['edit_payments', 'delete_payments'].some(permission => permissions.has(permission));
  const accountingOrPayrollRead = [
    'view_all_payments', 'view_accounting', 'view_payroll', 'settle_doctors',
    'manage_payroll_adjustments', 'create_payroll_payments', 'edit_payroll', 'approve_payroll',
  ].some(permission => permissions.has(permission));
  return patientSectionRead || paymentsModuleRead || paymentsActionRead || accountingOrPayrollRead;
}

function hasPaymentsWritePermission(session) {
  if (session?.role === 'manager') return true;
  const permissions = new Set(session?.permissions || []);
  const patientSectionWrite = hasPatientRecordContext(session) && permissions.has('view_payments') &&
    ['create_payments', 'edit_payments', 'delete_payments', 'approve_payments', 'pay_installments']
      .some(permission => permissions.has(permission));
  const paymentsModuleWrite = permissions.has('access_payments_page') &&
    ['create_payments', 'create_zero_discount_receipts', 'edit_payments', 'delete_payments', 'approve_payments',
      'create_installment_plans', 'pay_installments', 'manage_installments_restricted']
      .some(permission => permissions.has(permission));
  return patientSectionWrite || paymentsModuleWrite || permissions.has('approve_payroll');
}


function hasScopedStaffSelectionPermission(session) {
  if (!session || !Array.isArray(session.permissions)) return false;
  if (session.role === 'manager') return true;
  const permissions = new Set(session.permissions);
  const canSelectDoctors = [
    'select_doctors', 'create_patients', 'edit_patients',
    'view_appointments', 'create_appointments', 'edit_appointments', 'cancel_appointments',
    'delete_appointments', 'approve_appointments', 'view_treatments', 'view_all_treatments',
    'create_treatments', 'edit_treatments', 'view_insurance_only_treatments',
    'create_insurance_only_treatments', 'edit_insurance_only_treatments', 'view_reports',
    'settle_doctors',
  ].some(permission => permissions.has(permission));
  const canSelectAssistants = [
    'select_assistants', 'view_treatments', 'view_all_treatments',
    'create_treatments', 'edit_treatments',
  ].some(permission => permissions.has(permission));
  return canSelectDoctors || canSelectAssistants || permissions.has('manage_discounts');
}

function canReadTreatmentTariffCatalog(session) {
  if (!session || !Array.isArray(session.permissions)) return false;
  if (session.role === 'manager') return true;
  if (session.role === 'receptionist') return false;
  return ['create_treatments', 'edit_treatments'].some(permission => session.permissions.includes(permission));
}

function hasKeyPermission(session, key, operation) {
  if (!session || !Array.isArray(session.permissions)) return false;
  if (session.role === 'manager') return true;
  if (session.role === 'software_support' && key === 'users' && operation === 'read') return true;
  if (key === 'identity') return operation === 'read' || (operation === 'write' && session.permissions.includes('manage_settings'));
  if (key === 'staff' && operation === 'read' && hasScopedStaffSelectionPermission(session) &&
      !session.permissions.includes('access_patients_page')) return true;
  if (key === 'tariffs' && operation === 'read' && session.role !== 'receptionist' && canReadTreatmentTariffCatalog(session)) return true;
  if (key === 'patients' && operation === 'read') return hasPatientReadPermission(session);
  if (key === 'patients' && operation === 'write') return hasPatientWritePermission(session);
  if (key === 'treatments' && operation === 'read') return hasTreatmentReadPermission(session);
  if (key === 'treatments' && operation === 'write') return hasTreatmentWritePermission(session);
  if (key === 'appointments' && operation === 'read') return hasAppointmentsReadPermission(session);
  if (key === 'appointments' && operation === 'write') return hasAppointmentsWritePermission(session);
  if (key === 'payments' && operation === 'read') return hasPaymentsReadPermission(session);
  if (key === 'payments' && operation === 'write') return hasPaymentsWritePermission(session);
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

module.exports = { KEY_PERMISSIONS, FORM_OPERATION_PERMISSIONS, getFormChangeEvents, getFormChangeOperations, hasFormOperationPermission, hasKeyPermission, canReadTreatmentTariffCatalog, hasScopedStaffSelectionPermission };
