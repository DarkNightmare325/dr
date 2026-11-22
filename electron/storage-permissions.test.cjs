'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { hasKeyPermission, canReadTreatmentTariffCatalog } = require('./storage-permissions.cjs');
const permissionRegistry = require('../shared/permission-registry.json');

test('inventory creation permission grants catalogue reads but not transaction history or unrelated data', () => {
  const creator = { role: 'inventory_operator', permissions: ['create_inventory_items'] };
  assert.equal(hasKeyPermission(creator, 'inventory', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'inventory', 'write'), true);
  assert.equal(hasKeyPermission(creator, 'inventory_tx', 'read'), false);
  assert.equal(hasKeyPermission(creator, 'inventory_tx', 'write'), false);
  assert.equal(hasKeyPermission(creator, 'patients', 'read'), false);
});

test('delete-only referral access receives only the permission-scoped patient collection', () => {
  const deleter = { role: 'receptionist', permissions: ['delete_referral_letters'] };
  assert.equal(hasKeyPermission(deleter, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(deleter, 'patients', 'write'), true);
  assert.equal(hasKeyPermission(deleter, 'appointments', 'read'), false);
  assert.equal(hasKeyPermission(deleter, 'payments', 'read'), false);
  assert.equal(permissionRegistry.resources.referral_letters.operations.delete, 'delete_referral_letters');
});

test('retired appointment approval grants no patient, appointment or staff collection access', () => {
  const approver = { role: 'receptionist', permissions: ['approve_appointments'] };
  assert.equal(hasKeyPermission(approver, 'patients', 'read'), false);
  assert.equal(hasKeyPermission(approver, 'appointments', 'read'), false);
  assert.equal(hasKeyPermission(approver, 'appointments', 'write'), false);
  assert.equal(hasKeyPermission(approver, 'staff', 'read'), false);
});

test('accounting summary permission does not grant inventory catalogue or transaction reads', () => {
  const accountant = { role: 'accountant', permissions: ['view_accounting'] };
  assert.equal(hasKeyPermission(accountant, 'inventory', 'read'), false);
  assert.equal(hasKeyPermission(accountant, 'inventory_tx', 'read'), false);
});

test('treatment storage reads require treatment view and distinguish all-history access', () => {
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['create_treatments'] }, 'treatments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_treatments'] }, 'treatments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_all_treatments'] }, 'treatments', 'read'), true);
});

test('treatment creators can use insurer references and create claims without insurer administration write access', () => {
  const treatmentCreator = { role: 'receptionist', permissions: ['create_treatments'] };
  assert.equal(hasKeyPermission(treatmentCreator, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(treatmentCreator, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(treatmentCreator, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(treatmentCreator, 'claims', 'write'), true);
});

test('payment creation does not grant payment-history reads', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_payments'] }, 'payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments'] }, 'payments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_all_payments'] }, 'payments', 'read'), true);
});

test('patient-scoped installment grants cannot read the entire installment collection', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['manage_installments_restricted'] }, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['pay_installments'] }, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['pay_installments'] }, 'installment_plans', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['pay_installments'] }, 'payments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['pay_installments'] }, 'payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_patient_installments'] }, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_all_installments'] }, 'installment_plans', 'read'), true);
});

test('treatment financial editing is independent from treatment editing and tariff management', () => {
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['edit_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['manage_tariffs'] }, 'treatments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['edit_treatment_financials'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['manage_hidden_treatments'] }, 'treatments', 'write'), true);
});

test('print-only grants never authorize raw clinical, financial or insurance collection reads', () => {
  const cases = [
    ['print_appointments', 'appointments'],
    ['print_treatments', 'treatments'],
    ['print_payments', 'payments'],
    ['print_installments', 'installment_plans'],
    ['print_insurance_services', 'insurers'],
    ['print_expenses', 'expenses'],
  ];
  for (const [permission, key] of cases) {
    assert.equal(hasKeyPermission({ role: 'assistant', permissions: [permission] }, key, 'read'), false, permission + ' must not grant ' + key + ' read access');
  }
});

test('closing or reopening the workday includes the minimum workday read required by its operation', () => {
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'workday', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['close_workday'] }, 'workday', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['reopen_workday'] }, 'workday', 'read'), true);
});

test('authenticated users can read only the safe feature-lock and workday snapshots needed by modules', () => {
  const user = { role: 'assistant', permissions: [] };
  assert.equal(hasKeyPermission(user, 'features', 'read'), true);
  assert.equal(hasKeyPermission(user, 'features', 'write'), false);
  assert.equal(hasKeyPermission(user, 'workday', 'read'), true);
  assert.equal(hasKeyPermission(user, 'workday', 'write'), false);
});

test('audit write remains authenticated for ordinary and failure events but audit reads are explicit', () => {
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: [] }, 'audit', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: [] }, 'audit', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['view_audit'] }, 'audit', 'read'), true);
});

test('catalogue create/edit/delete grants cannot write to stock transaction history', () => {
  for (const permission of ['create_inventory_items', 'edit_inventory_items', 'delete_inventory_items']) {
    assert.equal(hasKeyPermission({ role: 'assistant', permissions: [permission] }, 'inventory_tx', 'write'), false);
  }
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['adjust_inventory'] }, 'inventory_tx', 'write'), true);
});

test('inventory catalogue and stock history reads require separate grants', () => {
  const catalogueOnly = { role: 'assistant', permissions: ['view_inventory'] };
  const historyOnly = { role: 'assistant', permissions: ['view_inventory_transactions'] };
  assert.equal(hasKeyPermission(catalogueOnly, 'inventory', 'read'), true);
  assert.equal(hasKeyPermission(catalogueOnly, 'inventory_tx', 'read'), false);
  assert.equal(hasKeyPermission(historyOnly, 'inventory', 'read'), false);
  assert.equal(hasKeyPermission(historyOnly, 'inventory_tx', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_accounting'] }, 'inventory_tx', 'read'), false);
});

test('payroll print grants do not independently reveal payroll or staff collections', () => {
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['print_payroll'] }, 'staff', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['print_payroll'] }, 'shifts', 'read'), false);
});

test('manager and software-support storage exceptions remain narrowly scoped', () => {
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'payments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'software_support', permissions: [] }, 'users', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'software_support', permissions: [] }, 'patients', 'read'), false);
});


test('insurance approval and receipt-entry permissions do not grant patient collection reads', () => {
  for (const permission of ['approve_insurance', 'receive_insurance_payments']) {
    assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: [permission] }, 'patients', 'read'), false);
    assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: [permission] }, 'claims', 'read'), true);
    assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: [permission] }, 'insurance_receipts', 'read'), true);
  }
});

test('explicit tariff permissions grant tariff work without patient or insurance-claim access', () => {
  const tariffOperator = {
    role: 'accountant',
    permissions: ['view_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
      'view_insurance_services', 'create_insurance_services', 'edit_insurance_services',
      'delete_insurance_services', 'approve_insurance_services'],
  };
  assert.equal(hasKeyPermission(tariffOperator, 'tariffs', 'read'), true);
  assert.equal(hasKeyPermission(tariffOperator, 'tariffs', 'write'), true);
  assert.equal(hasKeyPermission(tariffOperator, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(tariffOperator, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'patients', 'read'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'patients', 'write'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'claims', 'read'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'claims', 'write'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'insurance_receipts', 'read'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'insurance_receipts', 'write'), false);
});

test('legacy accounting grants retain accounting reads without treatment or inventory administration', () => {
  const accountant = { role: 'accountant', permissions: ['view_accounting'] };
  assert.equal(hasKeyPermission(accountant, 'treatments', 'read'), false);
  assert.equal(hasKeyPermission(accountant, 'payments', 'read'), true);
  assert.equal(hasKeyPermission(accountant, 'inventory_tx', 'read'), false);
});


test('atomic patient writes are permitted for the linked financial workflow permissions', () => {
  for (const permission of [
    'create_payments', 'edit_payments', 'create_treatments', 'delete_treatments', 'edit_treatment_financials',
    'create_installment_plans', 'pay_installments', 'void_installment_plans',
  ]) {
    assert.equal(hasKeyPermission({ role: 'accountant', permissions: [permission] }, 'patients', 'write'), true);
  }
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['create_installment_plans'] }, 'installment_plans', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['void_installment_plans'] }, 'installment_plans', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['void_installment_plans'] }, 'installment_plans', 'read'), false);
});


test('insurance-only treatment permissions unlock the treatment collection independently', () => {
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['view_insurance_only_treatments'] }, 'treatments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['create_insurance_only_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_patients'] }, 'treatments', 'read'), false);
});


test('insurance claim submission and insurer receipt writes use independent permissions', () => {
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['submit_insurance_claims'] }, 'claims', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['receive_insurance_payments'] }, 'claims', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['receive_insurance_payments'] }, 'insurance_receipts', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['submit_insurance_claims'] }, 'insurance_receipts', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['view_insurance'] }, 'claims', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['submit_insurance_claims'] }, 'patients', 'write'), true);
});


test('insurance workflow grants provide only the patient and worklist reads required by each task', () => {
  const submitter = { role: 'insurance_manager', permissions: ['submit_insurance_claims'] };
  const receiver = { role: 'insurance_manager', permissions: ['receive_insurance_payments'] };
  const viewInsurance = { role: 'insurance_manager', permissions: ['view_insurance'] };

  assert.equal(hasKeyPermission(submitter, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(submitter, 'patients', 'write'), true);
  assert.equal(hasKeyPermission(submitter, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(submitter, 'claims', 'write'), true);
  assert.equal(hasKeyPermission(submitter, 'insurance_receipts', 'read'), false);
  assert.equal(hasKeyPermission(submitter, 'insurance_receipts', 'write'), false);

  assert.equal(hasKeyPermission(receiver, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'claims', 'write'), true);
  assert.equal(hasKeyPermission(receiver, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'insurance_receipts', 'write'), true);
  assert.equal(hasKeyPermission(receiver, 'tariffs', 'write'), false);

  assert.equal(hasKeyPermission(viewInsurance, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(viewInsurance, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(viewInsurance, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(viewInsurance, 'claims', 'write'), false);
});

test('insurance manager permission template includes submission and payment workflow defaults', () => {
  const registry = require('../shared/permission-registry.json');
  assert.ok(registry.roleTemplates.insurance_manager.includes('submit_insurance_claims'));
  assert.ok(registry.roleTemplates.insurance_manager.includes('receive_insurance_payments'));
});


test('insurance reviewers can read claim and prior receipt data but cannot write receipt records', () => {
  const reviewer = { role: 'insurance_manager', permissions: ['approve_insurance'] };
  const receiver = { role: 'insurance_manager', permissions: ['receive_insurance_payments'] };
  assert.equal(hasKeyPermission(reviewer, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(reviewer, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(reviewer, 'claims', 'write'), true);
  assert.equal(hasKeyPermission(reviewer, 'insurance_receipts', 'write'), false);
  assert.equal(hasKeyPermission(receiver, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'insurance_receipts', 'write'), true);
});

test('insurance submission and receipt worklists can read insurer identities but not tariffs', () => {
  const submitter = { role: 'insurance_manager', permissions: ['submit_insurance_claims'] };
  const receiver = { role: 'insurance_manager', permissions: ['receive_insurance_payments'] };
  assert.equal(hasKeyPermission(submitter, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(submitter, 'tariffs', 'read'), false);
  assert.equal(hasKeyPermission(receiver, 'tariffs', 'read'), false);
  assert.equal(hasKeyPermission(submitter, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(receiver, 'insurers', 'write'), false);
});


test('inventory export permission grants catalogue read but never inventory writes', () => {
  const exporter = { role: 'accountant', permissions: ['export_inventory'] };
  assert.equal(hasKeyPermission(exporter, 'inventory', 'read'), true);
  assert.equal(hasKeyPermission(exporter, 'inventory', 'write'), false);
  assert.equal(hasKeyPermission(exporter, 'inventory_tx', 'read'), false);
});

test('granular insurer and tariff operators can read only the directories they manage', () => {
  for (const permission of ['create_insurance', 'edit_insurance', 'delete_insurance', 'approve_insurance']) {
    const user = { role: 'insurance_manager', permissions: [permission] };
    assert.equal(hasKeyPermission(user, 'insurers', 'read'), true, permission + ' should read insurer directory');
    assert.equal(hasKeyPermission(user, 'tariffs', 'read'), false, permission + ' should not read tariff directory');
    assert.equal(hasKeyPermission(user, 'claims', 'read'), permission === 'approve_insurance',
      permission + ' should read claim review data only when authorized to approve claims');
  }
  for (const permission of ['view_insurance_services', 'create_insurance_services', 'edit_insurance_services', 'delete_insurance_services', 'approve_insurance_services']) {
    const user = { role: 'insurance_manager', permissions: [permission] };
    assert.equal(hasKeyPermission(user, 'tariffs', 'read'), true, permission + ' should read the service directory');
    assert.equal(hasKeyPermission(user, 'insurers', 'read'), true, permission + ' should read insurer references');
    assert.equal(hasKeyPermission(user, 'claims', 'read'), false, permission + ' should not read patient claim worklists');
    assert.equal(hasKeyPermission(user, 'insurers', 'write'), false, permission + ' must not mutate insurer companies');
    assert.equal(hasKeyPermission(user, 'tariffs', 'write'), permission !== 'view_insurance_services', permission + ' write scope');
  }
  for (const permission of ['create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs']) {
    const user = { role: 'insurance_manager', permissions: [permission] };
    assert.equal(hasKeyPermission(user, 'tariffs', 'read'), true, permission + ' should read tariff directory');
    assert.equal(hasKeyPermission(user, 'insurers', 'read'), true, permission + ' should read the insurer selector');
    assert.equal(hasKeyPermission(user, 'claims', 'read'), false, permission + ' should not read patient claim worklists');
  }
});

test('insurer and tariff directory mutations require their exact independent grants', () => {
  for (const [permission, key] of [
    ['create_insurance', 'insurers'],
    ['edit_insurance', 'insurers'],
    ['delete_insurance', 'insurers'],
    ['approve_insurance', 'insurers'],
    ['create_tariffs', 'tariffs'],
    ['edit_tariffs', 'tariffs'],
    ['delete_tariffs', 'tariffs'],
    ['approve_tariffs', 'tariffs'],
  ]) {
    assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: [permission] }, key, 'write'), true);
  }
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['view_insurance'] }, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['view_tariffs'] }, 'tariffs', 'write'), false);
});

test('retired CRUD manager aliases cannot authorize storage collections', () => {
  const stale = {
    role: 'accountant',
    permissions: ['manage_tariffs', 'manage_staff', 'manage_shifts', 'manage_inventory',
      'manage_installments', 'manage_installments_restricted', 'manage_expenses'],
  };
  for (const [key, operation] of [
    ['patients', 'read'], ['patients', 'write'], ['tariffs', 'read'], ['tariffs', 'write'],
    ['insurers', 'read'], ['insurers', 'write'], ['claims', 'read'], ['claims', 'write'],
    ['insurance_receipts', 'read'], ['insurance_receipts', 'write'], ['staff', 'read'], ['staff', 'write'],
    ['shifts', 'read'], ['shifts', 'write'], ['inventory', 'read'], ['inventory', 'write'],
    ['inventory_tx', 'read'], ['inventory_tx', 'write'], ['installment_plans', 'read'],
    ['installment_plans', 'write'], ['expenses', 'read'], ['expenses', 'write'],
  ]) assert.equal(hasKeyPermission(stale, key, operation), false, key + '.' + operation);

  const tariffOperator = {
    role: 'accountant',
    permissions: ['view_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
      'view_insurance_services', 'create_insurance_services', 'edit_insurance_services',
      'delete_insurance_services', 'approve_insurance_services'],
  };
  assert.equal(hasKeyPermission(tariffOperator, 'tariffs', 'read'), true);
  assert.equal(hasKeyPermission(tariffOperator, 'tariffs', 'write'), true);
  assert.equal(hasKeyPermission(tariffOperator, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(tariffOperator, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'patients', 'read'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'claims', 'read'), false);
  assert.equal(hasKeyPermission(tariffOperator, 'insurance_receipts', 'read'), false);
});


test('treatment deletion and insurance-only edits pass the storage gate only with their exact grants', () => {
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['delete_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['edit_insurance_only_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_treatments'] }, 'treatments', 'write'), false);
});

test('payment edits require the explicit edit_payments grant at the storage gate', () => {
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'payments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['edit_payments'] }, 'payments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments'] }, 'payments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_payments'] }, 'payments', 'write'), true);
});


test('atomic patient-ledger writes permit only the matching edit and delete grants', () => {
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['edit_payments'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['delete_treatments'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['edit_payments'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['delete_treatments'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments'] }, 'patients', 'write'), false);
});


test('referral-letter permissions unlock patient records and only the required insurer lookup', () => {
  const creator = { role: 'receptionist', permissions: ['create_referral_letters'] };
  const editor = { role: 'receptionist', permissions: ['edit_referral_letters'] };
  const viewer = { role: 'receptionist', permissions: ['view_referral_letters'] };

  for (const user of [creator, editor, viewer]) {
    assert.equal(hasKeyPermission(user, 'patients', 'read'), true);
    assert.equal(hasKeyPermission(user, 'payments', 'read'), false);
    assert.equal(hasKeyPermission(user, 'claims', 'write'), false);
  }
  assert.equal(hasKeyPermission(creator, 'patients', 'write'), true);
  assert.equal(hasKeyPermission(editor, 'patients', 'write'), true);
  assert.equal(hasKeyPermission(viewer, 'patients', 'write'), false);
  assert.equal(hasKeyPermission(creator, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(editor, 'insurers', 'read'), false);
  assert.equal(hasKeyPermission(viewer, 'insurers', 'read'), false);
});

test('every delegable registered permission is available in the manager permission editor', () => {
  const registry = require('../shared/permission-registry.json');
  const policy = require('../shared/permission-policy.json');
  const nonDelegable = new Set([
    ...policy.managerOnly,
    ...policy.unavailable,
    ...(policy.systemOnly || []),
  ]);
  const staffPage = fs.readFileSync(path.join(__dirname, '../src/pages/StaffPage.tsx'), 'utf8');
  const exposed = new Set([...staffPage.matchAll(/key:\s*'([^']+)'/g)].map(match => match[1]));
  const assignable = Object.keys(registry.permissions).filter(permission => !nonDelegable.has(permission));
  const missing = assignable.filter(permission => !exposed.has(permission));
  assert.deepEqual(missing, []);
});


test('the user directory is not readable without the explicit view_users permission', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [] }, 'users', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_users'] }, 'users', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'users', 'read'), true);
});


test('patient storage writes never authorize patient deletion, including legacy grants', () => {
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['delete_patients'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['delete_patients', 'edit_patients'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'patients', 'write'), true);
});

test('patient lookup reads support authorized clinical and payment workflows without granting unrelated access', () => {
  const creatorOnly = { role: 'doctor', permissions: ['create_treatments'] };
  const treatmentViewer = { role: 'doctor', permissions: ['view_treatments', 'create_treatments'] };
  const appointmentCreator = { role: 'receptionist', permissions: ['create_appointments'] };
  const paymentCreator = { role: 'receptionist', permissions: ['create_payments'] };
  const accountantOnly = { role: 'accountant', permissions: ['view_accounting'] };

  assert.equal(hasKeyPermission(creatorOnly, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(treatmentViewer, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_hidden_treatments'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['manage_hidden_treatments'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['view_insurance_only_treatments'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['edit_patients'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_national_id'] }, 'patients', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_all_treatments'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_appointments'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(appointmentCreator, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(paymentCreator, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_dental_chart'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['edit_dental_chart'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(accountantOnly, 'patients', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_staff'] }, 'patients', 'read'), false);
  assert.equal(hasKeyPermission(creatorOnly, 'treatments', 'read'), false);
});


test('staff reads support operational selectors without granting the full roster to unrelated users', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_appointments'] }, 'staff', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_appointments'] }, 'staff', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['create_treatments'] }, 'staff', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['manage_discounts'] }, 'staff', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_accounting'] }, 'staff', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments'] }, 'staff', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_staff'] }, 'staff', 'read'), false);

  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['view_staff'] }, 'shifts', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['view_shifts'] }, 'shifts', 'read'), true);
});

test('payroll permissions request only the redacted deduction projection, not patient payment history', () => {
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_payroll'] }, 'payments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['manage_payroll_adjustments'] }, 'payments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['create_payroll_payments'] }, 'payments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_accounting'] }, 'doctor_payroll_payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_accounting'] }, 'doctor_commission_payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_accounting'] }, 'payments', 'read'), true);
});


test('accounting summary does not implicitly grant treatment administration, tariff management or inventory access', () => {
  const accounting = { role: 'accountant', permissions: ['view_accounting'] };
  assert.equal(hasKeyPermission(accounting, 'payments', 'read'), true);
  assert.equal(hasKeyPermission(accounting, 'expenses', 'read'), true);
  assert.equal(hasKeyPermission(accounting, 'claims', 'read'), false);
  assert.equal(hasKeyPermission(accounting, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(accounting, 'insurers', 'read'), false);
  assert.equal(hasKeyPermission(accounting, 'treatments', 'read'), false);
  assert.equal(hasKeyPermission(accounting, 'tariffs', 'read'), false);
  assert.equal(hasKeyPermission(accounting, 'inventory', 'read'), false);
  assert.equal(hasKeyPermission(accounting, 'inventory_tx', 'read'), false);
});


test('treatment-only grants can read tariff and insurer references but cannot manage them', () => {
  const creator = { role: 'doctor', permissions: ['create_treatments'] };
  assert.equal(hasKeyPermission(creator, 'tariffs', 'read'), true);
  assert.equal(canReadTreatmentTariffCatalog(creator), true);
  assert.equal(hasKeyPermission(creator, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'tariffs', 'write'), false);
  assert.equal(hasKeyPermission(creator, 'insurers', 'write'), false);
});


test('patient creation grants only limited patient collection reads', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_patients'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_patients'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['edit_patients'] }, 'patients', 'read'), true);
});


test('only payroll approvers can persist salary-deduction decisions in payment records', () => {
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['approve_payroll'] }, 'payments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['manage_payroll_adjustments'] }, 'payments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['create_payroll_payments'] }, 'payments', 'write'), false);
});


test('staff selector grants allow read-only staff identity projections without directory or write access', () => {
  const doctorPicker = { role: 'receptionist', permissions: ['select_doctors'] };
  const assistantPicker = { role: 'doctor', permissions: ['select_assistants'] };

  assert.equal(hasKeyPermission(doctorPicker, 'staff', 'read'), true);
  assert.equal(hasKeyPermission(doctorPicker, 'staff', 'write'), false);
  assert.equal(hasKeyPermission(doctorPicker, 'users', 'read'), false);
  assert.equal(hasKeyPermission(doctorPicker, 'shifts', 'read'), false);
  assert.equal(hasKeyPermission(assistantPicker, 'staff', 'read'), true);
  assert.equal(hasKeyPermission(assistantPicker, 'staff', 'write'), false);
});

test('registered receptionist profile grants daily workflow storage without broad finance or insurer access', () => {
  const receptionist = {
    role: 'receptionist',
    permissions: permissionRegistry.roleTemplates.receptionist,
  };
  for (const [key, operation] of [
    ['patients', 'read'], ['patients', 'write'],
    ['appointments', 'read'], ['appointments', 'write'],
    ['payments', 'read'], ['payments', 'write'],
    ['treatments', 'read'], ['installment_plans', 'write'], ['insurers', 'read'],
  ]) assert.equal(hasKeyPermission(receptionist, key, operation), true, key + '.' + operation);

  assert.equal(hasKeyPermission(receptionist, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission(receptionist, 'insurers', 'write'), false);
  assert.equal(canReadTreatmentTariffCatalog(receptionist), true);
  assert.equal(hasKeyPermission(receptionist, 'tariffs', 'read'), false);
  assert.equal(hasKeyPermission(receptionist, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(receptionist, 'audit', 'read'), false);
});
