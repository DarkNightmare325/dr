'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ALL_PERMISSION_IDS,
  ACTIVE_PERMISSION_IDS,
  PERMISSION_SCHEMA_VERSION,
  migratePermissionSchema,
  normalizePermissionSelection,
  hasCompletePermissionTree,
} = require('./permission-migration.cjs');
const registry = require('../shared/permission-registry.json');
const permissionPolicy = require('../shared/permission-policy.json');

function makeStore(users) {
  const values = new Map([['users', JSON.stringify(users)]]);
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    users() { return JSON.parse(values.get('users') || '[]'); },
  };
}

test('pre-v18 migration replaces receptionist grants with the fixed role template', () => {
  const store = makeStore([{
    id: 'legacy-receptionist', username: 'reception', role: 'receptionist',
    isActive: true, passwordHash: 'hash',
    permissions: [
      'view_dashboard', 'view_patients', 'view_all_patients', 'create_patients',
      'edit_patients', 'view_appointments', 'create_appointments', 'view_treatments',
      'create_treatments', 'create_payments', 'manage_settings', 'access_patients_page',
      'view_patient_search', 'open_patient_record',
    ],
    permissionSchemaVersion: 16,
  }]);
  const result = migratePermissionSchema(store);
  assert.equal(result.version, PERMISSION_SCHEMA_VERSION);
  assert.deepEqual(store.users()[0].permissions, normalizePermissionSelection(registry.roleTemplates.receptionist));
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('migration disables legacy technical manager accounts and clears their grants', () => {
  const store = makeStore([{
    id: 'tech-admin', username: 'tech', role: 'tech_admin',
    isActive: true, passwordHash: 'hash',
    permissions: ['manage_features', 'view_audit', 'manage_settings', 'view_patients'],
    permissionSchemaVersion: 16,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, []);
  assert.equal(store.users()[0].isActive, false);
});

test('migration disables every unsupported employee login role', () => {
  const store = makeStore([{
    id: 'tech-admin', username: 'tech', role: 'tech_admin',
    isActive: true, passwordHash: 'hash',
    permissions: ['view_audit', 'manage_settings'],
    permissionSchemaVersion: 16,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, []);
  assert.equal(store.users()[0].isActive, false);
});

test('schema 17 receptionist grants are replaced by the fixed template before the schema 28 rollout', () => {
  const store = makeStore([{
    id: 'current', username: 'current', role: 'receptionist',
    isActive: true, passwordHash: 'hash',
    permissions: [
      'access_patients_page', 'view_patient_page_header', 'view_patient_search',
      'view_patient_list', 'open_patient_record', 'view_patients',
      'view_treatments', 'manage_settings', 'view_audit',
    ],
    permissionSchemaVersion: 17,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, normalizePermissionSelection(registry.roleTemplates.receptionist));
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('active permissions are derived from the page tree and every tree ID is registered', () => {
  const flattened = [];
  const visit = node => {
    if (typeof node.permission === 'string') flattened.push(node.permission);
    (node.children || []).forEach(visit);
  };
  Object.values(registry.permissionTree).forEach(visit);
  assert.deepEqual(ACTIVE_PERMISSION_IDS, [...new Set(flattened)]);
  for (const permission of ACTIVE_PERMISSION_IDS) {
    assert.ok(registry.permissions[permission], 'permission tree references an unknown permission: ' + permission);
  }
  for (const [role, template] of Object.entries(registry.roleTemplates)) {
    assert.ok(Array.isArray(template), role + ' template must be an array');
    for (const permission of template) {
      assert.ok(ACTIVE_PERMISSION_IDS.includes(permission), role + ' includes a permission outside the active tree');
    }
  }
  const inactive = new Set([
    ...permissionPolicy.managerOnly,
    ...permissionPolicy.unavailable,
    ...(permissionPolicy.systemOnly || []),
  ]);
  const expectedActive = ALL_PERMISSION_IDS.filter(permission => !inactive.has(permission)).sort();
  assert.deepEqual(ACTIVE_PERMISSION_IDS.slice().sort(), expectedActive);
});

test('manager migration retains full system ownership while support remains isolated', () => {
  const store = makeStore([
    { id: 'manager', username: 'owner', role: 'manager', isActive: true, passwordHash: 'manager-hash',
      permissions: ['view_patients'], permissionSchemaVersion: 1 },
    { id: 'support', username: 'support', role: 'software_support', isActive: true, passwordHash: 'support-hash',
      permissions: ['view_patients'], permissionSchemaVersion: 16 },
  ]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, ALL_PERMISSION_IDS);
  assert.deepEqual(store.users()[1].permissions, []);
});

test('malformed stored permission values stop migration without changing user data', () => {
  const invalid = [{
    id: 'bad-user', username: 'bad', role: 'doctor', isActive: true, passwordHash: 'hash',
    permissions: ['view_patients', 17], permissionSchemaVersion: 16,
  }];
  const store = makeStore(invalid);
  const before = JSON.stringify(store.users());
  assert.throws(() => migratePermissionSchema(store), /ساختار معتبری ندارد/);
  assert.equal(JSON.stringify(store.users()), before);
});

test('role-bound global feature lock is not retained on non-technical accounts', () => {
  const store = makeStore([{
    id: 'assistant', username: 'assistant', role: 'assistant',
    isActive: true, passwordHash: 'hash',
    permissions: ['manage_features', 'access_patients_page'],
    permissionSchemaVersion: PERMISSION_SCHEMA_VERSION,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, ['access_patients_page']);
});

test('schema migration is idempotent after the clean-slate migration', () => {
  const store = makeStore([{
    id: 'employee', username: 'employee', role: 'assistant', isActive: true, passwordHash: 'hash',
    permissions: ['access_patients_page', 'view_treatments'], permissionSchemaVersion: 16,
  }]);
  assert.equal(migratePermissionSchema(store).changed, true);
  const afterFirst = JSON.stringify(store.users());
  assert.equal(migratePermissionSchema(store).changed, false);
  assert.equal(JSON.stringify(store.users()), afterFirst);
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('invalid future schema versions are rejected without rewriting users', () => {
  const store = makeStore([{
    id: 'future', username: 'future', role: 'doctor', isActive: true, passwordHash: 'hash',
    permissions: [], permissionSchemaVersion: PERMISSION_SCHEMA_VERSION + 1,
  }]);
  const before = JSON.stringify(store.users());
  assert.throws(() => migratePermissionSchema(store), /نسخه ساختار مجوز/);
  assert.equal(JSON.stringify(store.users()), before);
});

test('pre-v18 migration clears a legacy leaf grant rather than carrying it into the rebuilt page', () => {
  const store = makeStore([{
    id: 'nested-user', username: 'nested', role: 'doctor', isActive: true, passwordHash: 'hash',
    permissions: ['edit_referral_letters'], permissionSchemaVersion: 17,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, []);
});

test('schema 18 preserves valid grants and repairs ancestors during schema 19 rollout', () => {
  const store = makeStore([{
    id: 'current-user', username: 'current', role: 'doctor', isActive: true, passwordHash: 'hash',
    permissions: ['edit_referral_letters'], permissionSchemaVersion: 18,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, normalizePermissionSelection(['edit_referral_letters']));
  assert.equal(hasCompletePermissionTree(store.users()[0].permissions), true);
});

test('schema 19 rejects incomplete permission selections at the backend boundary', () => {
  assert.equal(hasCompletePermissionTree(['edit_referral_letters']), false);
  assert.equal(hasCompletePermissionTree(normalizePermissionSelection(['edit_referral_letters'])), true);
});

test('available dental-chart permissions survive the schema upgrade', () => {
  const store = makeStore([{
    id: 'legacy-dental', username: 'dental', role: 'doctor',
    isActive: true, passwordHash: 'hash',
    permissions: ['access_patients_page', 'open_patient_record',
      'view_dental_chart', 'edit_dental_chart', 'print_dental_chart'],
    permissionSchemaVersion: PERMISSION_SCHEMA_VERSION - 1,
  }]);
  migratePermissionSchema(store);
  assert.ok(store.users()[0].permissions.includes('view_dental_chart'));
  assert.ok(store.users()[0].permissions.includes('edit_dental_chart'));
  assert.ok(store.users()[0].permissions.includes('print_dental_chart'));
});

test('selecting a CRUD action does not implicitly grant the separate view operation', () => {
  const createAppointment = normalizePermissionSelection(['create_appointments']);
  assert.ok(createAppointment.includes('access_appointments_page'));
  assert.ok(createAppointment.includes('create_appointments'));
  assert.equal(createAppointment.includes('view_appointments'), false);

  const editPatient = normalizePermissionSelection(['edit_patients']);
  assert.ok(editPatient.includes('access_patients_page'));
  assert.ok(editPatient.includes('edit_patients'));
  assert.equal(editPatient.includes('view_patients'), false);

  const deletePayment = normalizePermissionSelection(['delete_payments']);
  assert.ok(deletePayment.includes('access_payments_page'));
  assert.ok(deletePayment.includes('delete_payments'));
  assert.equal(deletePayment.includes('view_payments'), false);
});


test('CRUD action selection grants page entry without granting the separate form-view operation', () => {
  const createAppointment = normalizePermissionSelection(['create_appointments']);
  assert.ok(createAppointment.includes('access_appointments_page'));
  assert.ok(createAppointment.includes('create_appointments'));
  assert.equal(createAppointment.includes('view_appointments'), false);

  const editTreatment = normalizePermissionSelection(['edit_treatments']);
  assert.ok(editTreatment.includes('access_treatments_page'));
  assert.ok(editTreatment.includes('edit_treatments'));
  assert.equal(editTreatment.includes('view_treatments'), false);

  const createTreatment = normalizePermissionSelection(['create_treatments']);
  assert.ok(createTreatment.includes('access_treatments_page'));
  assert.ok(createTreatment.includes('create_treatments'));
  assert.equal(createTreatment.includes('view_treatments'), false);

  const deletePayment = normalizePermissionSelection(['delete_payments']);
  assert.ok(deletePayment.includes('access_payments_page'));
  assert.ok(deletePayment.includes('delete_payments'));
  assert.equal(deletePayment.includes('view_payments'), false);

  const editMedicalHistory = normalizePermissionSelection(['edit_patient_medical_history']);
  assert.ok(editMedicalHistory.includes('access_patients_page'));
  assert.ok(editMedicalHistory.includes('open_patient_record'));
  assert.equal(editMedicalHistory.includes('view_patient_medical_history'), false);

  const payInstallment = normalizePermissionSelection(['pay_installments']);
  assert.equal(payInstallment.includes('view_patient_installments'), true);
  assert.ok(payInstallment.includes('pay_installments'));
});


test("page-contained forms inherit only page entry, never another form's view permission", () => {
  const cases = [
    ['create_tariffs', 'access_insurance_page', 'view_insurance', 'view_tariffs'],
    ['create_installment_plans', 'access_payments_page', 'view_payments', 'view_patient_installments'],
    ['create_expenses', 'access_accounting_page', 'view_accounting', 'view_expenses'],
    ['create_shifts', 'access_staff_page', 'view_staff', 'view_shifts'],
    ['approve_insurance', 'access_insurance_page', 'view_insurance'],
    ['approve_payments', 'access_payments_page', 'view_payments'],
  ];
  for (const [action, page, ...views] of cases) {
    const selected = normalizePermissionSelection([action]);
    assert.ok(selected.includes(page), action + ' must enter its containing page');
    for (const view of views) assert.equal(selected.includes(view), false, action + ' must not grant ' + view);
  }
});


test('patient subform actions inherit record opening but not general patient view', () => {
  for (const permission of ['edit_patient_medical_history', 'edit_dental_chart',
    'create_referral_letters', 'edit_referral_letters', 'delete_referral_letters']) {
    const selected = normalizePermissionSelection([permission]);
    assert.ok(selected.includes('access_patients_page'), permission);
    assert.ok(selected.includes('open_patient_record'), permission);
    assert.equal(selected.includes('view_patients'), false, permission);
  }
});


test('schema 22 removes only inherited patient directory view from open-record-only accounts', () => {
  const store = makeStore([
    {
      id: 'subform-only', username: 'subform', role: 'assistant',
      isActive: true, passwordHash: 'hash',
      permissions: ['access_patients_page', 'view_patients', 'open_patient_record',
        'view_patient_medical_history', 'edit_patient_medical_history'],
      permissionSchemaVersion: 21,
    },
    {
      id: 'directory-user', username: 'directory', role: 'assistant',
      isActive: true, passwordHash: 'hash',
      permissions: ['access_patients_page', 'view_patients', 'view_patient_search',
        'open_patient_record', 'edit_patient_medical_history'],
      permissionSchemaVersion: 21,
    },
  ]);
  migratePermissionSchema(store);
  const [subform, directory] = store.users();
  assert.ok(subform.permissions.includes('open_patient_record'));
  assert.ok(subform.permissions.includes('edit_patient_medical_history'));
  assert.equal(subform.permissions.includes('view_patients'), false);
  assert.ok(directory.permissions.includes('view_patients'));
  assert.ok(directory.permissions.includes('view_patient_search'));
});


test('schema 25 repairs referral permission ancestors without granting general patient directory access', () => {
  const store = makeStore([{
    id: 'referral-editor', username: 'referral', role: 'assistant', isActive: true, passwordHash: 'hash',
    permissions: ['edit_referral_letters'], permissionSchemaVersion: 23,
  }]);
  migratePermissionSchema(store);
  const user = store.users()[0];
  assert.ok(user.permissions.includes('access_patients_page'));
  assert.ok(user.permissions.includes('open_patient_record'));
  assert.ok(user.permissions.includes('view_referral_letters'));
  assert.ok(user.permissions.includes('edit_referral_letters'));
  assert.equal(user.permissions.includes('view_patients'), false);
  assert.equal(hasCompletePermissionTree(user.permissions), true);
  assert.equal(user.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});


test('schema 25 separates installment plan creation from patient installment viewing', () => {
  const store = makeStore([
    {
      id: 'plan-creator', username: 'plan', role: 'assistant', isActive: true, passwordHash: 'hash',
      permissions: ['access_payments_page', 'view_patient_installments', 'create_installment_plans'],
      permissionSchemaVersion: 23,
    },
    {
      id: 'installment-payer', username: 'payer', role: 'assistant', isActive: true, passwordHash: 'hash',
      permissions: ['access_payments_page', 'view_patient_installments', 'pay_installments'],
      permissionSchemaVersion: 23,
    },
  ]);
  migratePermissionSchema(store);
  const [creator, payer] = store.users();
  assert.ok(creator.permissions.includes('create_installment_plans'));
  assert.equal(creator.permissions.includes('view_patient_installments'), false);
  assert.ok(payer.permissions.includes('view_patient_installments'));
  assert.ok(payer.permissions.includes('pay_installments'));
  assert.equal(payer.permissions.includes('view_installments'), false);
  assert.equal(creator.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
  assert.equal(payer.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('schema 24 upgrade does not auto-grant the newly assignable patient archive permission', () => {
  const store = makeStore([{
    id: 'legacy-archive', username: 'archive', role: 'assistant',
    isActive: true, passwordHash: 'hash',
    permissions: ['access_patients_page', 'edit_patients', 'delete_patients'],
    permissionSchemaVersion: 24,
  }]);
  migratePermissionSchema(store);
  const user = store.users()[0];
  assert.ok(user.permissions.includes('edit_patients'));
  assert.equal(user.permissions.includes('delete_patients'), false);
  assert.equal(user.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});


test('fixed receptionist permissions replace customized legacy grants during schema migration', () => {
  const store = makeStore([{
    id: 'fixed-receptionist', username: 'reception', role: 'receptionist',
    isActive: true, passwordHash: 'hash',
    permissions: ['access_patients_page', 'view_patient_search', 'view_patients', 'manage_settings'],
    permissionSchemaVersion: PERMISSION_SCHEMA_VERSION - 1,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, normalizePermissionSelection(registry.roleTemplates.receptionist));
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});


test('migration leaves only one active manager and one active receptionist account', () => {
  const store = makeStore([
    { id: 'manager-1', username: 'owner', role: 'manager', isActive: true, passwordHash: 'hash', permissions: [], permissionSchemaVersion: 28 },
    { id: 'manager-2', username: 'owner2', role: 'manager', isActive: true, passwordHash: 'hash', permissions: [], permissionSchemaVersion: 28 },
    { id: 'reception-1', username: 'reception', role: 'receptionist', isActive: true, passwordHash: 'hash', permissions: [], permissionSchemaVersion: 28 },
    { id: 'reception-2', username: 'reception2', role: 'receptionist', isActive: true, passwordHash: 'hash', permissions: [], permissionSchemaVersion: 28 },
    { id: 'doctor-1', username: 'doctor', role: 'doctor', isActive: true, passwordHash: 'hash', permissions: ['view_patients'], permissionSchemaVersion: 28 },
  ]);
  migratePermissionSchema(store);
  const users = store.users();
  assert.deepEqual(users.filter(user => user.isActive).map(user => user.id), ['manager-1', 'reception-1']);
  assert.deepEqual(users.find(user => user.id === 'reception-1').permissions, registry.roleTemplates.receptionist);
  for (const id of ['manager-2', 'reception-2', 'doctor-1']) {
    assert.equal(users.find(user => user.id === id).isActive, false);
    assert.deepEqual(users.find(user => user.id === id).permissions, []);
  }
});
