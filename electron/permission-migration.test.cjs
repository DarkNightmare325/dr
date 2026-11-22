'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  ALL_PERMISSION_IDS,
  PERMISSION_SCHEMA_VERSION,
  migratePermissionSchema,
} = require('./permission-migration.cjs');
const permissionPolicy = require('../shared/permission-policy.json');
const {
  ClinicAuthService,
  hashPassword,
} = require('./auth-service.cjs');

function makeStore(users, staff = []) {
  const values = new Map([
    ['users', JSON.stringify(users)],
    ['staff', JSON.stringify(staff)],
  ]);
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    users() { return JSON.parse(values.get('users') || '[]'); },
  };
}

test('predefined role templates contain only known delegable permission IDs', () => {
  const registry = require('../shared/permission-registry.json');
  const protectedIds = new Set([
    ...permissionPolicy.managerOnly,
    ...permissionPolicy.unavailable,
    ...(permissionPolicy.systemOnly || []),
  ]);
  for (const [role, template] of Object.entries(registry.roleTemplates || {})) {
    assert.equal(Array.isArray(template), true, role + ' template must be an array');
    assert.equal(new Set(template).size, template.length, role + ' template must not duplicate grants');
    for (const permission of template) {
      assert.ok(registry.permissions[permission], role + ' references an unknown permission ' + permission);
      assert.equal(protectedIds.has(permission), false, role + ' includes a non-delegable permission ' + permission);
    }
  }
  assert.equal(registry.roleTemplates.receptionist.includes('view_dashboard'), false);
  assert.equal(registry.roleTemplates.receptionist.includes('view_national_id'), false);
  assert.equal(registry.roleTemplates.receptionist.includes('view_all_patients'), false);
  assert.equal(registry.roleTemplates.receptionist.includes('print_patients'), true);
  assert.equal(registry.roleTemplates.receptionist.includes('select_assistants'), true);
  assert.equal(registry.roleTemplates.receptionist.includes('view_patient_installments'), false);
  assert.equal(registry.roleTemplates.receptionist.includes('view_financial_balance'), false);
  assert.equal(registry.roleTemplates.receptionist.includes('view_accounting'), false);
  assert.equal(registry.roleTemplates.receptionist.includes('view_patient_payment_balance'), true);
});

test('manager migration grants every registered permission without changing identity or credentials', () => {
  const original = [{
    id: 'manager-1',
    username: 'owner',
    fullName: 'Clinic Owner',
    role: 'manager',
    roleTitle: 'مدیر',
    isActive: true,
    passwordHash: 'unchanged-manager-hash',
    permissions: ['view_patients'],
    permissionSchemaVersion: 1,
  }];
  const store = makeStore(original);
  assert.deepEqual(migratePermissionSchema(store), {
    changed: true,
    version: PERMISSION_SCHEMA_VERSION,
    users: 1,
  });
  const [manager] = store.users();
  assert.equal(manager.id, original[0].id);
  assert.equal(manager.username, original[0].username);
  assert.equal(manager.passwordHash, original[0].passwordHash);
  assert.deepEqual(manager.permissions, ALL_PERMISSION_IDS);
  assert.equal(manager.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('manager without a permission list is upgraded to the complete registered grant set', () => {
  const store = makeStore([{
    id: 'manager-legacy',
    username: 'owner',
    role: 'manager',
    isActive: true,
    passwordHash: 'hash',
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, ALL_PERMISSION_IDS);
});

test('non-manager permissions are normalized to unique known IDs without gaining new grants', () => {
  const legacyPermissions = ['view_treatments', 'edit_treatments', 'view_payments'];
  const store = makeStore([{
    id: 'doctor-1',
    username: 'doctor',
    role: 'doctor',
    isActive: true,
    passwordHash: 'doctor-hash',
    permissions: [...legacyPermissions, 'view_treatments', 'manage_settings', 'stale_removed_permission'],
    permissionSchemaVersion: 1,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, legacyPermissions);
  assert.equal(store.users()[0].permissions.includes('edit_treatment_financials'), false);
  assert.equal(store.users()[0].permissions.includes('view_all_treatments'), false);
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('non-manager migration strips manager-only, unavailable and system-only permissions', () => {
  const rejected = [...permissionPolicy.managerOnly, ...permissionPolicy.unavailable, ...(permissionPolicy.systemOnly || [])];
  const store = makeStore([{
    id: 'assistant-1',
    username: 'assistant',
    role: 'assistant',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_treatments', 'view_dental_chart', ...rejected,
      'edit_expenses', 'delete_expenses', 'approve_expenses'],
    permissionSchemaVersion: PERMISSION_SCHEMA_VERSION,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, ['view_treatments', 'view_dental_chart']);
  assert.equal(store.users()[0].permissions.some(permission => rejected.includes(permission)), false);
  assert.equal(store.users()[0].permissions.includes('record_audit_events'), false);
});

test('the legacy hidden-treatment compatibility grant is applied only before schema version one', () => {
  const legacy = makeStore([{
    id: 'legacy-doctor',
    username: 'legacy',
    role: 'doctor',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_insurance'],
  }]);
  migratePermissionSchema(legacy);
  assert.deepEqual(legacy.users()[0].permissions, ['view_insurance', 'manage_hidden_treatments']);

  const current = makeStore([{
    id: 'current-doctor',
    username: 'current',
    role: 'doctor',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_insurance'],
    permissionSchemaVersion: 1,
  }]);
  migratePermissionSchema(current);
  assert.deepEqual(current.users()[0].permissions, ['view_insurance']);
});

test('permission schema migration preserves explicit grants and does not auto-grant zero receipts', () => {
  const store = makeStore([{
    id: 'legacy-cashier', username: 'cashier', role: 'accountant', isActive: true, passwordHash: 'hash',
    permissions: ['view_payments', 'create_payments', 'edit_payments', 'void_payments', 'edit_patients', 'view_insurance'], permissionSchemaVersion: 7,
  }]);
  migratePermissionSchema(store);
  const permissions = store.users()[0].permissions;
  for (const permission of ['create_payments','edit_payments','delete_payments','create_referral_letters','edit_referral_letters']) assert.ok(permissions.includes(permission));
  assert.equal(permissions.includes('void_payments'), false);
  assert.equal(permissions.includes('view_referral_letters'), false);
  assert.equal(permissions.includes('create_zero_discount_receipts'), false);
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('legacy patient editors without insurance access do not gain referral-letter permissions', () => {
  const store = makeStore([{
    id: 'legacy-patient-editor', username: 'patient-editor', role: 'receptionist', isActive: true, passwordHash: 'hash',
    permissions: ['view_patients', 'edit_patients'], permissionSchemaVersion: 7,
  }]);
  migratePermissionSchema(store);
  assert.equal(store.users()[0].permissions.includes('create_referral_letters'), false);
  assert.equal(store.users()[0].permissions.includes('edit_referral_letters'), false);
});

 test('legacy patient editors with explicit insurance access retain their referral-letter workflow', () => {
  const store = makeStore([{
    id: 'legacy-insurance-editor', username: 'insurance-editor', role: 'receptionist', isActive: true, passwordHash: 'hash',
    permissions: ['view_patients', 'edit_patients', 'view_insurance'], permissionSchemaVersion: 7,
  }]);
  migratePermissionSchema(store);
  assert.equal(store.users()[0].permissions.includes('create_referral_letters'), true);
  assert.equal(store.users()[0].permissions.includes('edit_referral_letters'), true);
});

test('tariff management never grants referral-letter access during legacy migration', () => {
  const store = makeStore([{
    id: 'legacy-tariff-editor', username: 'tariff-editor', role: 'accountant', isActive: true, passwordHash: 'hash',
    permissions: ['manage_tariffs'], permissionSchemaVersion: 15,
  }]);
  migratePermissionSchema(store);
  const permissions = store.users()[0].permissions;
  assert.equal(permissions.includes('view_referral_letters'), false);
  assert.equal(permissions.includes('create_referral_letters'), false);
  assert.equal(permissions.includes('edit_referral_letters'), false);
  assert.equal(permissions.includes('view_insurance'), false);
});

 test('legacy accounts without a staff link remain unlinked', () => {
  const store = makeStore([{
    id: 'old-accountant',
    username: 'accountant',
    role: 'accountant',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_accounting'],
  }]);
  migratePermissionSchema(store);
  assert.equal(store.users()[0].staffId, null);
});

test('schema 16 expands legacy management aliases into independent grants and removes the aliases', () => {
  const legacy = makeStore([{
    id: 'legacy-operators', username: 'legacy-operators', role: 'accountant',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: [
      'manage_tariffs', 'manage_staff', 'manage_shifts', 'manage_inventory',
      'manage_installments', 'manage_installments_restricted', 'manage_expenses',
    ],
    permissionSchemaVersion: 15,
  }]);
  const result = migratePermissionSchema(legacy);
  const permissions = new Set(legacy.users()[0].permissions);
  assert.equal(result.version, 16);
  for (const permission of [
    'view_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
    'view_insurance_services', 'create_insurance_services', 'edit_insurance_services',
    'delete_insurance_services', 'approve_insurance_services',
    'view_staff', 'create_staff', 'edit_staff', 'delete_staff',
    'view_shifts', 'create_shifts', 'edit_shifts', 'delete_shifts', 'approve_shifts',
    'view_inventory', 'create_inventory_items', 'edit_inventory_items', 'delete_inventory_items',
    'adjust_inventory', 'view_inventory_transactions',
    'view_installments', 'view_all_installments', 'view_patient_installments',
    'create_installment_plans', 'edit_installment_plans', 'void_installment_plans', 'pay_installments',
    'view_expenses', 'create_expenses',
  ]) assert.equal(permissions.has(permission), true, permission);
  for (const alias of [
    'manage_tariffs', 'manage_staff', 'manage_shifts', 'manage_inventory',
    'manage_installments', 'manage_installments_restricted', 'manage_expenses',
  ]) assert.equal(permissions.has(alias), false, alias);
  for (const unrelated of [
    'view_insurance', 'submit_insurance_claims', 'receive_insurance_payments',
    'view_referral_letters', 'create_referral_letters', 'edit_referral_letters',
    'view_payroll', 'edit_payroll', 'approve_payroll', 'export_inventory',
  ]) assert.equal(permissions.has(unrelated), false, unrelated);
  assert.equal(legacy.users()[0].passwordHash, 'unchanged-hash');
  assert.equal(legacy.users()[0].permissionSchemaVersion, 16);
});

test('schema 16 preserves former accountant defaults as explicit permissions once', () => {
  const legacy = makeStore([{
    id: 'legacy-accountant', username: 'legacy-accountant', role: 'accountant',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['view_accounting'], permissionSchemaVersion: 15,
  }]);
  migratePermissionSchema(legacy);
  const permissions = legacy.users()[0].permissions;
  for (const permission of [
    'view_dashboard', 'view_installments', 'view_all_installments', 'view_patient_installments',
    'create_installment_plans', 'edit_installment_plans', 'void_installment_plans', 'pay_installments',
  ]) assert.equal(permissions.includes(permission), true, permission);
  assert.equal(permissions.includes('manage_installments'), false);
});

test('schema 16 does not re-expand aliases or infer grants from already migrated roles', () => {
  const current = makeStore([{
    id: 'current-accountant', username: 'current-accountant', role: 'accountant',
    staffId: null, isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['view_accounting'], permissionSchemaVersion: 16,
  }]);
  const result = migratePermissionSchema(current);
  assert.equal(result.changed, false);
  assert.deepEqual(current.users()[0].permissions, ['view_accounting']);
});

test('retired CRUD management aliases are non-delegable and absent from role templates', () => {
  const registry = require('../shared/permission-registry.json');
  const protectedIds = new Set([
    ...permissionPolicy.managerOnly,
    ...permissionPolicy.unavailable,
    ...(permissionPolicy.systemOnly || []),
  ]);
  for (const permission of [
    'manage_tariffs', 'manage_staff', 'manage_shifts', 'manage_inventory',
    'manage_installments', 'manage_installments_restricted', 'manage_expenses',
  ]) assert.equal(protectedIds.has(permission), true, permission);
  for (const permission of registry.roleTemplates.accountant) {
    assert.ok(registry.permissions[permission]);
    assert.equal(protectedIds.has(permission), false, permission);
  }
});

test('migration is idempotent and does not rewrite users after current schema version', () => {
  const store = makeStore([{
    id: 'doctor-1',
    username: 'doctor',
    role: 'doctor',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_treatments'],
  }]);
  migratePermissionSchema(store);
  const first = JSON.stringify(store.users());
  let writes = 0;
  const readOnlyAfterFirstMigration = {
    getItem: store.getItem,
    setItem(key, value) {
      writes += 1;
      store.setItem(key, value);
    },
  };
  assert.equal(migratePermissionSchema(readOnlyAfterFirstMigration).changed, false);
  assert.equal(writes, 0);
  assert.equal(JSON.stringify(store.users()), first);
});

test('malformed permission values abort before writing', () => {
  const store = makeStore([{
    id: 'doctor-1',
    username: 'doctor',
    role: 'doctor',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_treatments', 42],
  }]);
  const before = JSON.stringify(store.users());
  assert.throws(() => migratePermissionSchema(store), /ساختار معتبری ندارد/);
  assert.equal(JSON.stringify(store.users()), before);
});

test('failed transactional persistence leaves the original users unchanged', () => {
  const raw = JSON.stringify([{
    id: 'manager-1',
    username: 'owner',
    role: 'manager',
    isActive: true,
    passwordHash: 'hash',
    permissions: ['view_patients'],
  }]);
  const store = {
    getItem() { return raw; },
    setItem() { throw new Error('simulated sqlite transaction failure'); },
  };
  assert.throws(() => migratePermissionSchema(store), /simulated sqlite/);
});

test('existing users can log in after migration with the original password hash', async () => {
  const password = 'LegacyAccountPass!2026';
  const passwordHash = await hashPassword(password);
  const store = makeStore([{
    id: 'legacy-user-1',
    username: 'legacyuser',
    fullName: 'Legacy Accountant',
    role: 'accountant',
    roleTitle: 'حسابدار',
    staffId: null,
    isActive: true,
    passwordHash,
    permissions: ['view_accounting'],
  }], [{
    id: 'staff-accountant-1',
    fullName: 'Legacy Accountant',
    role: 'accountant',
    status: 'active',
  }]);
  migratePermissionSchema(store);
  const service = new ClinicAuthService({ store });
  const sessionUser = await service.login({ username: 'legacyuser', password }, 77);
  assert.equal(sessionUser.id, 'legacy-user-1');
  assert.deepEqual(service.requireSession(77).permissions, [
    'view_accounting',
    'view_dashboard',
    'view_installments',
    'view_all_installments',
    'view_patient_installments',
    'create_installment_plans',
    'edit_installment_plans',
    'void_installment_plans',
    'pay_installments',
  ]);
});


test('new staff selector permissions survive migration without granting staff directory access', () => {
  const store = makeStore([{
    id: 'selector-user',
    username: 'picker',
    fullName: 'Picker User',
    role: 'receptionist',
    passwordHash: 'unchanged-hash',
    isActive: true,
    permissions: ['select_doctors', 'view_national_id', 'view_patients', 'view_patient_payment_balance'],
    permissionSchemaVersion: 12,
  }]);
  const result = migratePermissionSchema(store);
  assert.equal(result.version, PERMISSION_SCHEMA_VERSION);
  assert.deepEqual(store.users()[0].permissions, [
    'select_doctors', 'view_patients', 'view_patient_payment_balance',
    'print_patients', 'select_assistants',
  ]);
  assert.equal(store.users()[0].permissions.includes('view_staff'), false);
});


test('schema 15 removes legacy national-ID and clinic-wide patient grants', () => {
  const store = makeStore([{
    id: 'receptionist-legacy',
    username: 'reception',
    role: 'receptionist',
    isActive: true,
    passwordHash: 'unchanged-hash',
    permissions: ['view_dashboard', 'view_patients', 'view_patient_installments', 'create_appointments'],
    permissionSchemaVersion: 9,
  }]);

  const result = migratePermissionSchema(store);
  const user = store.users()[0];
  assert.equal(result.version, PERMISSION_SCHEMA_VERSION);
  assert.equal(user.permissions.includes('view_dashboard'), false);
  assert.equal(user.permissions.includes('view_national_id'), false);
  assert.equal(user.permissions.includes('view_patients'), true);
  assert.equal(user.permissions.includes('view_patient_payment_balance'), true);
  assert.equal(user.permissions.includes('view_all_patients'), false);
  assert.equal(user.permissions.includes('print_patients'), true);
  assert.equal(user.permissions.includes('select_assistants'), true);
  assert.equal(user.permissions.includes('view_financial_balance'), false);
  assert.equal(user.permissions.includes('view_accounting'), false);
  assert.equal(user.permissions.includes('view_all_installments'), false);
  assert.equal(user.permissions.includes('view_patient_installments'), false);
  assert.equal(user.passwordHash, 'unchanged-hash');
  assert.equal(user.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});

test('schema 15 keeps directory, print and assistant selection without broad history or accounting access', () => {
  const store = makeStore([{
    id: 'receptionist-directory', username: 'reception-directory', role: 'receptionist',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['create_treatments', 'create_appointments'],
    permissionSchemaVersion: 10,
  }]);

  migratePermissionSchema(store);
  const user = store.users()[0];
  assert.ok(user.permissions.includes('view_patients'));
  assert.ok(user.permissions.includes('view_patient_payment_balance'));
  assert.ok(user.permissions.includes('create_treatments'));
  assert.ok(user.permissions.includes('create_appointments'));
  assert.equal(user.permissions.includes('view_financial_balance'), false);
  assert.equal(user.permissions.includes('edit_patients'), false);
  assert.equal(user.permissions.includes('view_dashboard'), false);
  assert.equal(user.permissions.includes('view_all_patients'), false);
  assert.equal(user.permissions.includes('print_patients'), true);
  assert.equal(user.permissions.includes('select_assistants'), true);
  assert.equal(user.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
  assert.equal(user.passwordHash, 'unchanged-hash');
});

test('schema 15 does not re-grant manually revoked receptionist permissions after migration', () => {
  const store = makeStore([{
    id: 'receptionist-current', username: 'reception-current', role: 'receptionist',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['view_patients'], permissionSchemaVersion: 13,
  }]);

  migratePermissionSchema(store);
  const user = store.users()[0];
  assert.deepEqual(user.permissions, ['view_patients']);
  assert.equal(user.permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
});



test('schema 15 removes the legacy clinic-wide patient grant but preserves later explicit grants', () => {
  const legacyStore = makeStore([{
    id: 'receptionist-legacy-wide', username: 'reception-wide', role: 'receptionist',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['view_patients', 'view_all_patients'], permissionSchemaVersion: 14,
  }]);
  migratePermissionSchema(legacyStore);
  assert.deepEqual(legacyStore.users()[0].permissions, ['view_patients']);

  const explicitlyGrantedStore = makeStore([{
    id: 'receptionist-explicit-wide', username: 'reception-explicit-wide', role: 'receptionist',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['view_patients', 'view_all_patients'], permissionSchemaVersion: 16,
  }]);
  migratePermissionSchema(explicitlyGrantedStore);
  assert.deepEqual(explicitlyGrantedStore.users()[0].permissions, ['view_patients', 'view_all_patients']);
});

test('schema 15 retains national-ID visibility only when explicitly granted after migration', () => {
  const store = makeStore([{
    id: 'receptionist-explicit-id', username: 'reception-explicit-id', role: 'receptionist',
    isActive: true, passwordHash: 'unchanged-hash',
    permissions: ['view_patients', 'view_national_id'], permissionSchemaVersion: 16,
  }]);
  migratePermissionSchema(store);
  assert.deepEqual(store.users()[0].permissions, ['view_patients', 'view_national_id']);
});
