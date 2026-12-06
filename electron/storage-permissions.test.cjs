'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { getFormChangeEvents, getFormChangeOperations, hasKeyPermission, canReadTreatmentTariffCatalog, hasScopedStaffSelectionPermission } = require('./storage-permissions.cjs');
const permissionRegistry = require('../shared/permission-registry.json');

test('form change event classifier is exported for the atomic storage authorization handler', () => {
  const before = [{ id: 'record-1', label: 'Before' }];
  const after = [
    { id: 'record-1', label: 'After' },
    { id: 'record-2', label: 'New record' },
  ];

  assert.deepEqual(
    getFormChangeEvents('options', before, after).map(({ operation, source }) => ({ operation, source })),
    [
      { operation: 'update', source: 'record' },
      { operation: 'create', source: 'record' },
    ],
  );
  assert.deepEqual(getFormChangeOperations('options', before, after), ['update', 'create']);
});


test('inventory creation permission grants catalogue reads but not transaction history or unrelated data', () => {
  const creator = { role: 'inventory_operator', permissions: ['create_inventory_items'] };
  assert.equal(hasKeyPermission(creator, 'inventory', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'inventory', 'write'), true);
  assert.equal(hasKeyPermission(creator, 'inventory_tx', 'read'), false);
  assert.equal(hasKeyPermission(creator, 'inventory_tx', 'write'), false);
  assert.equal(hasKeyPermission(creator, 'patients', 'read'), false);
});

test('treatment creation grants only the patient lookup projection needed by the treatment form', () => {
  for (const permissions of [
    ['access_treatments_page'],
    ['access_treatments_page', 'create_insurance_only_treatments'],
  ]) {
    const user = { role: 'doctor', permissions };
    assert.equal(hasKeyPermission(user, 'patients', 'read'), false);
    assert.equal(hasKeyPermission(user, 'patients', 'write'), false);
  }
  const creator = { role: 'doctor', permissions: ['access_treatments_page', 'create_treatments'] };
  assert.equal(hasKeyPermission(creator, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'patients', 'write'), false);
  assert.equal(hasKeyPermission(creator, 'treatments', 'read'), false);
  assert.equal(hasKeyPermission(creator, 'treatments', 'write'), true);
});

test('page entry, page title and the data parent alone do not expose patient records', () => {
  for (const permissions of [
    ['access_patients_page'],
    ['access_patients_page', 'view_patient_page_header'],
    ['access_patients_page', 'view_patients'],
  ]) {
    const user = { role: 'receptionist', permissions };
    assert.equal(hasKeyPermission(user, 'patients', 'read'), false, JSON.stringify(permissions));
    assert.equal(hasKeyPermission(user, 'patients', 'write'), false, JSON.stringify(permissions));
  }
});

test('opening a patient record grants a scoped read without granting the patient directory', () => {
  for (const child of ['view_patient_search', 'view_patient_list']) {
    const user = { role: 'receptionist', permissions: ['access_patients_page', 'view_patients', child] };
    assert.equal(hasKeyPermission(user, 'patients', 'read'), true, child);
    assert.equal(hasKeyPermission(user, 'patients', 'write'), false, child);
  }
  const openOnly = { role: 'receptionist', permissions: ['access_patients_page', 'open_patient_record'] };
  assert.equal(hasKeyPermission(openOnly, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(openOnly, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_patient_search'] }, 'patients', 'read'), false);
});

test('treatment records inside a patient file require the full patient record parent chain', () => {
  const parent = ['access_patients_page', 'view_patients', 'open_patient_record'];
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_treatments'] }, 'treatments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...parent, 'view_treatments'] }, 'treatments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...parent, 'view_treatments', 'view_all_treatments'] }, 'treatments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['access_treatments_page', 'view_treatments'] }, 'treatments', 'read'), false);
});

test('treatment creators can use insurer references and create claims without insurer administration write access', () => {
  const treatmentCreator = { role: 'receptionist', permissions: ['create_treatments'] };
  assert.equal(hasKeyPermission(treatmentCreator, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(treatmentCreator, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(treatmentCreator, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(treatmentCreator, 'claims', 'write'), true);
});

test('patient payment reads require an opened patient record and the payment-section view parent', () => {
  const patientRecord = ['access_patients_page', 'view_patients', 'open_patient_record'];
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_payments'] }, 'payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments'] }, 'payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...patientRecord, 'view_payments'] }, 'payments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...patientRecord, 'edit_payments'] }, 'payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_all_payments'] }, 'payments', 'read'), true);
});

test('patient-scoped installment grants cannot read the entire installment collection', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['manage_installments_restricted'] }, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['pay_installments'] }, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['pay_installments'] }, 'installment_plans', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_patient_installments'] }, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['view_all_installments'] }, 'installment_plans', 'read'), true);
});

test('treatment edits require opened patient context, section view and matching action permission', () => {
  const base = ['access_patients_page', 'view_patients', 'open_patient_record', 'view_treatments'];
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...base, 'edit_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['manage_tariffs'] }, 'treatments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...base, 'edit_treatment_financials'] }, 'treatments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...base, 'view_financial_balance', 'edit_treatment_financials'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...base, 'manage_hidden_treatments'] }, 'treatments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...base, 'view_hidden_treatments', 'manage_hidden_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...base, 'edit_insurance_only_treatments'] }, 'treatments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: [...base, 'view_insurance_only_treatments', 'edit_insurance_only_treatments'] }, 'treatments', 'write'), true);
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

test('legacy accounting grants retain accounting and receipt reads without claim or treatment details', () => {
  const accountant = { role: 'accountant', permissions: ['view_accounting'] };
  assert.equal(hasKeyPermission(accountant, 'treatments', 'read'), false);
  assert.equal(hasKeyPermission(accountant, 'payments', 'read'), true);
  assert.equal(hasKeyPermission(accountant, 'claims', 'read'), false);
  assert.equal(hasKeyPermission(accountant, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(accountant, 'inventory_tx', 'read'), false);
});


test('patient section writes require page entry, patient record opening, section view and action grants', () => {
  const record = ['access_patients_page', 'view_patients', 'open_patient_record'];
  const cases = [
    [['access_patients_page', 'create_patients'], true],
    [[...record, 'edit_patients'], true],
    [[...record, 'view_patient_medical_history', 'edit_patient_medical_history'], true],
    [[...record, 'view_treatments', 'delete_treatments'], true],
    [[...record, 'view_payments', 'edit_payments'], true],
    [[...record, 'view_referral_letters', 'delete_referral_letters'], true],
    [[...record, 'view_dental_chart', 'edit_dental_chart'], true],
    [['edit_payments'], false],
    [['view_treatments', 'delete_treatments'], false],
    [['view_referral_letters', 'create_referral_letters'], false],
    [[...record, 'edit_dental_chart'], false],
    [[...record, 'view_dental_chart', 'edit_dental_chart'], true],
    [['submit_insurance_claims'], false],
    [['manage_tariffs'], false],
  ];
  for (const [permissions, expected] of cases) {
    assert.equal(hasKeyPermission({ role: 'assistant', permissions }, 'patients', 'write'), expected, permissions.join(','));
  }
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
  assert.equal(hasKeyPermission({ role: 'insurance_manager', permissions: ['submit_insurance_claims'] }, 'patients', 'write'), false);
});


test('legacy insurance workflow grants do not bypass the rebuilt patient page controls', () => {
  const submitter = { role: 'insurance_manager', permissions: ['submit_insurance_claims'] };
  const receiver = { role: 'insurance_manager', permissions: ['receive_insurance_payments'] };
  const viewInsurance = { role: 'insurance_manager', permissions: ['view_insurance'] };

  for (const user of [submitter, receiver, viewInsurance]) {
    assert.equal(hasKeyPermission(user, 'patients', 'read'), false);
    assert.equal(hasKeyPermission(user, 'patients', 'write'), false);
  }
  assert.equal(hasKeyPermission(submitter, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(submitter, 'claims', 'write'), true);
  assert.equal(hasKeyPermission(submitter, 'insurance_receipts', 'read'), false);
  assert.equal(hasKeyPermission(submitter, 'insurance_receipts', 'write'), false);
  assert.equal(hasKeyPermission(receiver, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'claims', 'write'), true);
  assert.equal(hasKeyPermission(receiver, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(receiver, 'insurance_receipts', 'write'), true);
  assert.equal(hasKeyPermission(viewInsurance, 'claims', 'read'), true);
  assert.equal(hasKeyPermission(viewInsurance, 'insurance_receipts', 'read'), true);
  assert.equal(hasKeyPermission(viewInsurance, 'claims', 'write'), false);
});

test('role templates grant active role-specific page-tree capabilities and preserve the global technical feature lock', () => {
  const registry = require('../shared/permission-registry.json');
  const mainPages = {
    receptionist: 'access_patients_page',
    doctor: 'access_treatments_page',
    assistant: 'access_patients_page',
    insurance_manager: 'access_insurance_page',
    accountant: 'access_accounting_page',
  };
  for (const [role, permission] of Object.entries(mainPages)) {
    assert.ok(registry.roleTemplates[role].length > 0, role + ' must have a usable role template');
    assert.ok(registry.roleTemplates[role].includes(permission), role + ' must include its main page entry');
  }
  assert.deepEqual(registry.roleTemplates.tech_admin, ['manage_features']);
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

test('legacy manage_tariffs reads only the insurer and tariff references it manages', () => {
  const legacy = { role: 'accountant', permissions: ['manage_tariffs'] };
  assert.equal(hasKeyPermission(legacy, 'insurers', 'read'), true);
  assert.equal(hasKeyPermission(legacy, 'tariffs', 'read'), true);
  assert.equal(hasKeyPermission(legacy, 'patients', 'read'), false);
  assert.equal(hasKeyPermission(legacy, 'claims', 'read'), false);
  assert.equal(hasKeyPermission(legacy, 'insurance_receipts', 'read'), false);
});


test('treatment deletion and insurance-only edits pass the storage gate only with their exact grants', () => {
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['delete_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['edit_insurance_only_treatments'] }, 'treatments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_treatments'] }, 'treatments', 'write'), false);
});

test('patient payment writes require record context, section view and the independent action grant', () => {
  const patientRecord = ['access_patients_page', 'view_patients', 'open_patient_record'];
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'payments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['edit_payments'] }, 'payments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_payments', 'edit_payments'] }, 'payments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...patientRecord, 'view_payments'] }, 'payments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...patientRecord, 'view_payments', 'edit_payments'] }, 'payments', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['create_payments'] }, 'payments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['approve_payroll'] }, 'payments', 'write'), true);
});


test('patient-ledger edits require opened patient context, section view and matching action', () => {
  const patientRecord = ['access_patients_page', 'view_patients', 'open_patient_record'];
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: [...patientRecord, 'view_payments', 'edit_payments'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: [...patientRecord, 'view_treatments', 'delete_treatments'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['edit_payments'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['delete_treatments'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [...patientRecord, 'view_payments'] }, 'patients', 'write'), false);
});


test('referral actions work only inside an opened patient record and require their own grants', () => {
  const record = ['access_patients_page', 'view_patients', 'open_patient_record', 'view_referral_letters'];
  const creator = { role: 'receptionist', permissions: [...record, 'create_referral_letters'] };
  const editor = { role: 'receptionist', permissions: [...record, 'edit_referral_letters'] };
  const viewer = { role: 'receptionist', permissions: [...record] };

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

test('only active permission-tree nodes are assignable from the manager permission editor', () => {
  const registry = require('../shared/permission-registry.json');
  const staffPage = fs.readFileSync(path.join(__dirname, '../src/pages/StaffPage.tsx'), 'utf8');
  const { ACTIVE_PERMISSION_IDS } = require('./permission-migration.cjs');
  const flattened = [];
  const visit = node => {
    if (typeof node.permission === 'string') flattened.push(node.permission);
    (node.children || []).forEach(visit);
  };
  Object.values(registry.permissionTree).forEach(visit);
  assert.deepEqual(ACTIVE_PERMISSION_IDS, [...new Set(flattened)]);
  for (const permission of ACTIVE_PERMISSION_IDS) {
    assert.ok(registry.permissions[permission], 'missing permission definition: ' + permission);
  }
  for (const [role, permissions] of Object.entries(registry.roleTemplates)) {
    for (const permission of permissions) {
      assert.ok(ACTIVE_PERMISSION_IDS.includes(permission), role + ' has an inactive grant');
    }
  }
  assert.match(staffPage, /Object\.values\(permissionRegistry\.permissionTree\)/);
  assert.match(staffPage, /flattenPermissionTree\(node\)/);
  assert.ok(ACTIVE_PERMISSION_IDS.length < Object.keys(registry.permissions).length);
});


test('the user directory is not readable without the explicit view_users permission', () => {
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: [] }, 'users', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['view_users'] }, 'users', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'users', 'read'), true);
});


test('legacy patient deletion is not assignable and demographic edits need page, view and edit parents', () => {
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['delete_patients'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['delete_patients', 'edit_patients'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['access_patients_page', 'edit_patients'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'manager', permissions: [] }, 'patients', 'write'), true);
});

test('only active patient-page controls can read patient records', () => {
  const searcher = { role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'view_patient_search'] };
  const directory = { role: 'receptionist', permissions: ['access_patients_page', 'view_patients', 'view_patient_list'] };
  const opener = { role: 'doctor', permissions: ['access_patients_page', 'view_patients', 'open_patient_record'] };
  const creator = { role: 'receptionist', permissions: ['access_patients_page', 'create_patients'] };
  assert.equal(hasKeyPermission(searcher, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(directory, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(opener, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'patients', 'read'), true);
  for (const legacy of [
    { role: 'doctor', permissions: ['view_treatments'] },
    { role: 'receptionist', permissions: ['view_appointments'] },
    { role: 'receptionist', permissions: ['edit_patients'] },
  ]) assert.equal(hasKeyPermission(legacy, 'patients', 'read'), false);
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


test('accounting summary does not grant claim, treatment, tariff management or inventory reads', () => {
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
  const creator = { role: 'receptionist', permissions: ['access_patients_page', 'create_patients'] };
  assert.equal(hasKeyPermission(creator, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'receptionist', permissions: ['edit_patients'] }, 'patients', 'read'), false);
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

test('receptionist template exposes only its intended scoped storage workflows', () => {
  const receptionist = {
    role: 'receptionist',
    permissions: permissionRegistry.roleTemplates.receptionist,
  };
  assert.ok(receptionist.permissions.includes('access_patients_page'));
  assert.ok(receptionist.permissions.includes('access_appointments_page'));
  assert.ok(receptionist.permissions.includes('access_payments_page'));
  assert.equal(hasKeyPermission(receptionist, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(receptionist, 'appointments', 'read'), true);
  assert.equal(hasKeyPermission(receptionist, 'payments', 'read'), true);
  assert.equal(hasKeyPermission(receptionist, 'payments', 'write'), true);
  assert.equal(hasKeyPermission(receptionist, 'installment_plans', 'read'), false);
  assert.equal(hasKeyPermission(receptionist, 'staff', 'read'), false);
  assert.equal(hasScopedStaffSelectionPermission(receptionist), true);
  assert.equal(hasKeyPermission(receptionist, 'inventory', 'read'), false);
  assert.equal(hasKeyPermission(receptionist, 'tariffs', 'read'), true);
  assert.equal(canReadTreatmentTariffCatalog(receptionist), true);
});

test('medical-history editing requires its edit grant, not the separate view grant', () => {
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['view_patient_medical_history'] }, 'patients', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['access_patients_page', 'open_patient_record', 'view_patient_medical_history'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['access_patients_page', 'open_patient_record', 'edit_patient_medical_history'] }, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['access_patients_page', 'open_patient_record', 'edit_patient_medical_history'] }, 'patients', 'write'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['access_patients_page', 'open_patient_record', 'view_patient_medical_history'] }, 'patients', 'write'), false);
});

test('patient demographic edits require page entry, record view and edit grants', () => {
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['edit_patients'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'edit_patients'] }, 'patients', 'write'), true);
});

test('referral actions require record opening and their own action grant, not referral view', () => {
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['delete_referral_letters'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['access_patients_page', 'open_patient_record', 'view_referral_letters'] }, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['access_patients_page', 'open_patient_record', 'delete_referral_letters'] }, 'patients', 'write'), true);
});

test('patient appointment reads require an opened patient record and appointment-section view parent', () => {
  const patientRecord = ['access_patients_page', 'view_patients', 'open_patient_record'];
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['view_appointments'] }, 'appointments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: [...patientRecord, 'view_appointments'] }, 'appointments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: [...patientRecord, 'edit_appointments'] }, 'appointments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['access_appointments_page', 'view_appointments'] }, 'appointments', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['view_appointments', 'create_appointments'] }, 'appointments', 'write'), false);
  assert.equal(hasKeyPermission({ role: 'assistant', permissions: ['access_appointments_page', 'view_appointments', 'create_appointments'] }, 'appointments', 'write'), true);
});


test('form CRUD permissions are independent and classify actual record changes', () => {
  const { FORM_OPERATION_PERMISSIONS, getFormChangeOperations, hasFormOperationPermission } = require('./storage-permissions.cjs');
  const user = { role: 'receptionist', permissions: ['create_appointments'] };
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.appointments.create, ['create_appointments']);
  assert.equal(hasFormOperationPermission(user, 'appointments', 'create'), true);
  assert.equal(hasFormOperationPermission(user, 'appointments', 'update'), false);
  assert.equal(hasFormOperationPermission(user, 'appointments', 'delete'), false);
  assert.deepEqual(getFormChangeOperations('appointments', '[]', '[{"id":"a"}]'), ['create']);
  assert.deepEqual(getFormChangeOperations('appointments', '[{"id":"a","status":"new"}]', '[{"id":"a","status":"done"}]'), ['update']);
  assert.deepEqual(getFormChangeOperations('appointments', '[{"id":"a"}]', '[]'), ['delete']);
  assert.deepEqual(getFormChangeOperations('appointments', '[{"id":"a"}]', '[{"id":"a"}]'), []);
});

test('derived patient ledger balances do not masquerade as patient-form edits', () => {
  const { getFormChangeOperations } = require('./storage-permissions.cjs');
  assert.deepEqual(
    getFormChangeOperations('patients',
      '[{"id":"p1","name":"Sara","balance":100,"installmentBalance":50}]',
      '[{"id":"p1","name":"Sara","balance":80,"installmentBalance":30}]'),
    [],
  );
  assert.deepEqual(
    getFormChangeOperations('patients',
      '[{"id":"p1","name":"Sara","balance":100}]',
      '[{"id":"p1","name":"Mary","balance":100}]'),
    ['update'],
  );
});

test('a form grant does not grant CRUD operations on related forms', () => {
  const { hasFormOperationPermission } = require('./storage-permissions.cjs');
  const treatmentCreator = { role: 'doctor', permissions: ['create_treatments'] };
  assert.equal(hasFormOperationPermission(treatmentCreator, 'treatments', 'create'), true);
  assert.equal(hasFormOperationPermission(treatmentCreator, 'insurers', 'update'), false);
  assert.equal(hasFormOperationPermission(treatmentCreator, 'claims', 'create'), false);
});


test('four CRUD operations are evaluated independently for each form', () => {
  const { FORM_OPERATION_PERMISSIONS, hasFormOperationPermission } = require('./storage-permissions.cjs');
  const creator = { role: 'assistant', permissions: ['create_appointments'] };
  assert.equal(hasFormOperationPermission(creator, 'appointments', 'create'), true);
  assert.equal(hasFormOperationPermission(creator, 'appointments', 'read'), false);
  assert.equal(hasFormOperationPermission(creator, 'appointments', 'update'), false);
  assert.equal(hasFormOperationPermission(creator, 'appointments', 'delete'), false);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.appointments, {
    read: ['view_appointments'],
    create: ['create_appointments'],
    update: ['edit_appointments', 'cancel_appointments', 'approve_appointments'],
    delete: ['delete_appointments', 'cancel_appointments'],
  });
});

test('treatment creation does not grant independent claim CRUD permission', () => {
  const { hasFormOperationPermission } = require('./storage-permissions.cjs');
  const creator = { role: 'receptionist', permissions: ['create_treatments'] };
  assert.equal(hasFormOperationPermission(creator, 'treatments', 'create'), true);
  assert.equal(hasFormOperationPermission(creator, 'claims', 'create'), false);
  assert.equal(hasFormOperationPermission(creator, 'insurers', 'update'), false);
});

test('installment receipts use the installment action permission, not general payment creation', () => {
  const { hasFormOperationPermission } = require('./storage-permissions.cjs');
  const payer = { role: 'receptionist', permissions: ['pay_installments'] };
  const downpaymentCreator = { role: 'receptionist', permissions: ['create_installment_plans'] };
  const installmentReceipt = { installmentPaymentKind: 'installment' };
  const downpaymentReceipt = { installmentPaymentKind: 'downpayment' };
  const ordinaryReceipt = { installmentPaymentKind: undefined };
  assert.equal(hasFormOperationPermission(payer, 'payments', 'create', installmentReceipt), true);
  assert.equal(hasFormOperationPermission(payer, 'payments', 'create', ordinaryReceipt), false);
  assert.equal(hasFormOperationPermission(downpaymentCreator, 'payments', 'create', downpaymentReceipt), true);
  assert.equal(hasFormOperationPermission(downpaymentCreator, 'payments', 'create', ordinaryReceipt), false);
});

test('computed patient balance and last-visit fields do not require patient-form editing', () => {
  const { getFormChangeEvents } = require('./storage-permissions.cjs');
  const before = '[{"id":"p1","firstName":"Sara","balance":100,"installmentBalance":50,"lastVisitJalali":"1405/01/01"}]';
  const after = '[{"id":"p1","firstName":"Sara","balance":80,"installmentBalance":30,"lastVisitJalali":"1405/01/02"}]';
  assert.deepEqual(getFormChangeEvents('patients', before, after), []);
});

test('soft delete transitions are distinguished from ordinary edits', () => {
  const { getFormChangeEvents } = require('./storage-permissions.cjs');
  const before = '[{"id":"a1","isDeleted":false}]';
  const after = '[{"id":"a1","isDeleted":true}]';
  assert.deepEqual(getFormChangeEvents('appointments', before, after).map(change => change.operation), ['delete']);
  assert.deepEqual(getFormChangeEvents('appointments', before, '[{"id":"a1","isDeleted":false,"status":"cancelled"}]').map(change => change.operation), ['update']);
});


test('tariff administration is not an insurer, claim or insurance receipt write permission', () => {
  const tariffAdmin = { role: 'accountant', permissions: ['manage_tariffs'] };
  assert.equal(hasKeyPermission(tariffAdmin, 'insurers', 'write'), false);
  assert.equal(hasKeyPermission(tariffAdmin, 'claims', 'write'), false);
  assert.equal(hasKeyPermission(tariffAdmin, 'insurance_receipts', 'write'), false);
  const { FORM_OPERATION_PERMISSIONS } = require('./storage-permissions.cjs');
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.insurers.create, ['create_insurance']);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.claims.update,
    ['submit_insurance_claims', 'approve_insurance', 'receive_insurance_payments']);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.insurance_receipts.create, ['receive_insurance_payments']);
});


test('patient delete is accepted as an independent patient-form write operation', () => {
  const deletionOperator = { role: 'assistant', permissions: ['access_patients_page', 'delete_patients'] };
  assert.equal(hasKeyPermission(deletionOperator, 'patients', 'write'), true);
  assert.equal(hasKeyPermission(deletionOperator, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(deletionOperator, 'payments', 'write'), false);
  assert.equal(hasKeyPermission(deletionOperator, 'insurers', 'write'), false);
});


test('treatment creation can read current workday state without getting workday management permissions', () => {
  const creator = { role: 'doctor', permissions: ['access_treatments_page', 'create_treatments'] };
  assert.equal(hasKeyPermission(creator, 'workday', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'workday', 'write'), false);
});


test('installment receipt permissions remain separate from ordinary payment creation', () => {
  const { FORM_OPERATION_PERMISSIONS, hasFormOperationPermission } = require('./storage-permissions.cjs');
  const payer = { role: 'receptionist', permissions: ['pay_installments'] };
  const creator = { role: 'receptionist', permissions: ['create_installment_plans'] };
  assert.equal(hasFormOperationPermission(payer, 'payments', 'create', { installmentPaymentKind: 'installment' }), true);
  assert.equal(hasFormOperationPermission(payer, 'payments', 'create', {}), false);
  assert.equal(hasFormOperationPermission(creator, 'payments', 'create', { installmentPaymentKind: 'downpayment' }), true);
  assert.equal(hasFormOperationPermission(creator, 'payments', 'create', {}), false);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.installment_plans.create, ['create_installment_plans']);
});


test('payment action permissions can read only the payments form data they operate on', () => {
  for (const permission of ['edit_payments', 'delete_payments']) {
    const user = { role: 'accountant', permissions: ['access_payments_page', permission] };
    assert.equal(hasKeyPermission(user, 'payments', 'read'), true, permission);
    assert.equal(hasKeyPermission(user, 'payments', 'write'), true, permission);
  }
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['edit_payments'] }, 'payments', 'read'), false);
  assert.equal(hasKeyPermission({ role: 'accountant', permissions: ['edit_payments'] }, 'payments', 'write'), false);
});


test('payment CRUD map contains only payment-form actions and expenses remain append-only', () => {
  const { FORM_OPERATION_PERMISSIONS } = require('./storage-permissions.cjs');
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.payments.update, ['edit_payments']);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.payments.delete, ['delete_payments']);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.expenses.update, []);
  assert.deepEqual(FORM_OPERATION_PERMISSIONS.expenses.delete, []);
});


test('financial treatment edit grants expose only the patient rows needed when ledger view is also granted', () => {
  const financialEditor = {
    role: 'accountant',
    permissions: ['access_treatments_page', 'edit_treatment_financials', 'view_financial_balance'],
  };
  assert.equal(hasKeyPermission(financialEditor, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(financialEditor, 'patients', 'write'), false);
  assert.equal(hasKeyPermission({
    role: 'accountant', permissions: ['access_treatments_page', 'edit_treatment_financials'],
  }, 'patients', 'read'), false);
});


test('treatment creation has scoped patient-picker read access without patient-form write access', () => {
  const creator = {
    role: 'doctor',
    permissions: ['access_treatments_page', 'create_treatments'],
  };
  assert.equal(hasKeyPermission(creator, 'patients', 'read'), true);
  assert.equal(hasKeyPermission(creator, 'patients', 'write'), false);
  assert.equal(hasKeyPermission(
    { role: 'doctor', permissions: ['access_treatments_page'] },
    'patients', 'read',
  ), false);
});


test('open-record permission permits a scoped patient read without general directory view', () => {
  const scoped = { role: 'doctor', permissions: ['access_patients_page', 'open_patient_record', 'edit_patient_medical_history'] };
  assert.equal(hasKeyPermission(scoped, 'patients', 'read'), true);
  assert.equal(hasKeyPermission({ role: 'doctor', permissions: ['access_patients_page'] }, 'patients', 'read'), false);
});
