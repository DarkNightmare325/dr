'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeSafeUserUpdates, updateOwnToothNumberDisplay } = require('./user-management.cjs');
const { ALL_PERMISSION_IDS } = require('./auth-service.cjs');
const { ACTIVE_PERMISSION_IDS, normalizePermissionSelection } = require('./permission-migration.cjs');
const permissionPolicy = require('../shared/permission-policy.json');
const permissionRegistry = require('../shared/permission-registry.json');

const permissions = ACTIVE_PERMISSION_IDS;
function fixture() {
  return [
    { id: 'manager-1', username: 'owner', fullName: 'Clinic Owner', role: 'manager', roleTitle: 'مدیر',
      isActive: true, permissions: [...ALL_PERMISSION_IDS], mustChangePassword: false, passwordHash: 'manager-hash' },
    { id: 'user-1', username: 'accountant', fullName: 'Clinic Accountant', role: 'accountant', roleTitle: 'حسابدار',
      isActive: true, permissions: normalizePermissionSelection(['view_patient_search']), mustChangePassword: false, passwordHash: 'accountant-hash' },
  ];
}
function updateUsers(users, change, session = { userId: 'manager-1', role: 'manager' }) {
  const incoming = structuredClone(users);
  change(incoming);
  return JSON.parse(mergeSafeUserUpdates(JSON.stringify(users), incoming, session, permissions));
}

test('manager can independently grant only currently implemented permissions regardless of job title', () => {
  const users = fixture();
  const merged = updateUsers(users, incoming => { incoming[1].permissions = normalizePermissionSelection(['view_patient_search', 'view_national_id']); });
  assert.deepEqual(merged[1].permissions, normalizePermissionSelection(['view_patient_search', 'view_national_id']));
  assert.equal(merged[1].passwordHash, 'accountant-hash');
  assert.equal(merged[1].role, 'accountant');
});

test('custom permissions are stored independently for accounts with the same role', () => {
  const users = fixture();
  users.push({
    id: 'user-2', username: 'second-accountant', fullName: 'Second Accountant',
    role: 'accountant', roleTitle: 'حسابدار', isActive: true,
    permissions: normalizePermissionSelection(['view_patient_search']),
    mustChangePassword: false, passwordHash: 'second-hash',
  });
  const customFirst = normalizePermissionSelection(['view_patient_search', 'view_national_id']);
  const customSecond = normalizePermissionSelection(['view_patient_search', 'view_dental_chart']);
  const incoming = structuredClone(users);
  incoming[1].permissions = customFirst;
  incoming[2].permissions = customSecond;
  const merged = JSON.parse(mergeSafeUserUpdates(
    JSON.stringify(users), incoming, { userId: 'manager-1', role: 'manager' }, permissions,
  ));
  assert.deepEqual(merged[1].permissions, customFirst);
  assert.deepEqual(merged[2].permissions, customSecond);
  assert.equal(merged[1].passwordHash, 'accountant-hash');
  assert.equal(merged[2].passwordHash, 'second-hash');
});

test('renderer cannot promote a user to manager or alter identity and password state', () => {
  const users = fixture();
  assert.throws(() => updateUsers(users, incoming => { incoming[1].role = 'manager'; }), /تغییر هویت/);
  assert.throws(() => updateUsers(users, incoming => { incoming[1].username = 'attacker'; }), /تغییر هویت/);
  assert.throws(() => updateUsers(users, incoming => { incoming[1].mustChangePassword = true; }), /وضعیت امنیتی/);
  const merged = updateUsers(users, incoming => { incoming[1].passwordHash = 'attacker-hash'; });
  assert.equal(merged[1].passwordHash, 'accountant-hash');
});

test('permission updates reject unknown and duplicate permission identifiers', () => {
  const users = fixture();
  assert.throws(() => updateUsers(users, incoming => { incoming[1].permissions = ['unknown_permission']; }), /فهرست مجوزها/);
  assert.throws(() => updateUsers(users, incoming => { incoming[1].permissions = ['view_patients', 'view_patients']; }), /فهرست مجوزها/);
});

test('manager permissions are immutable through the generic renderer persistence path', () => {
  const users = fixture();
  assert.throws(() => updateUsers(users, incoming => { incoming[0].permissions = []; }), /مجوزهای حساب مدیر/);
});

test('manager full permission set is accepted unchanged while ordinary accounts remain delegated', () => {
  const users = fixture();
  users[0].permissions = [...ALL_PERMISSION_IDS];
  users[1].permissions = normalizePermissionSelection(['view_patient_search']);
  const incoming = structuredClone(users);
  const merged = JSON.parse(mergeSafeUserUpdates(
    JSON.stringify(users),
    incoming,
    { userId: 'manager-1', role: 'manager' },
    ALL_PERMISSION_IDS,
  ));
  assert.deepEqual(merged[0].permissions, ALL_PERMISSION_IDS);
  assert.deepEqual(merged[1].permissions, normalizePermissionSelection(['view_patient_search']));
});

test('user persistence rejects manager-only, unavailable and system-only grants even when the allowlist contains them', () => {
  const users = fixture();
  const forbidden = [
    ...permissionPolicy.managerOnly,
    ...permissionPolicy.unavailable,
    ...(permissionPolicy.systemOnly || []),
  ].filter(permission => ALL_PERMISSION_IDS.includes(permission));
  for (const permission of forbidden) {
    const incoming = structuredClone(users);
    incoming[1].permissions = [...normalizePermissionSelection(['view_patient_search']), permission];
    assert.throws(() => mergeSafeUserUpdates(
      JSON.stringify(users),
      incoming,
      { userId: 'manager-1', role: 'manager' },
      ALL_PERMISSION_IDS,
    ), /فهرست مجوزها/);
  }
});

test('manager cannot deactivate their own account or the last active manager', () => {
  const users = fixture();
  assert.throws(() => updateUsers(users, incoming => { incoming[0].isActive = false; }), /حساب فعال خودش/);
  const onlyManager = [users[0], { ...users[1] }];
  assert.throws(() => {
    const incoming = structuredClone(onlyManager);
    incoming[0].isActive = false;
    mergeSafeUserUpdates(JSON.stringify(onlyManager), incoming, { userId: 'another-manager', role: 'manager' }, permissions);
  }, /حداقل یک حساب مدیر فعال/);
});

test('non-manager sessions cannot modify users and account creation or deletion is rejected', () => {
  const users = fixture();
  const incoming = structuredClone(users);
  assert.throws(() => mergeSafeUserUpdates(JSON.stringify(users), incoming,
    { userId: 'user-1', role: 'accountant' }, permissions), /فقط برای مدیر/);
  assert.throws(() => mergeSafeUserUpdates(JSON.stringify(users), [incoming[0]],
    { userId: 'manager-1', role: 'manager' }, permissions), /ایجاد یا حذف حساب/);
});

test('authenticated users can persist only their own tooth-number display preference', () => {
  const users = fixture();

  for (const userId of ['manager-1', 'user-1']) {
    const updated = JSON.parse(updateOwnToothNumberDisplay(JSON.stringify(users), userId, 'palmer'));
    const updatedUser = updated.find(user => user.id === userId);
    const originalUser = users.find(user => user.id === userId);
    assert.equal(updatedUser.toothNumberDisplay, 'palmer');

    const { toothNumberDisplay: _preference, ...updatedWithoutPreference } = updatedUser;
    assert.deepEqual(updatedWithoutPreference, originalUser);
    assert.deepEqual(
      updated.filter(user => user.id !== userId),
      users.filter(user => user.id !== userId),
    );
  }
});

test('tooth-number preference updates reject unknown users and invalid display modes', () => {
  const users = JSON.stringify(fixture());
  assert.throws(() => updateOwnToothNumberDisplay(users, 'missing-user', 'fdi'), /حساب فعال/);
  assert.throws(() => updateOwnToothNumberDisplay(users, 'user-1', 'other'), /شیوه نمایش/);
  assert.throws(() => updateOwnToothNumberDisplay(users, '', 'palmer'), /نشست معتبر/);
});

test('manager cannot alter the protected software-support account', () => {
  const users = [...fixture(), {
    id: 'support', username: 'blackcaddy', fullName: 'پشتیبان نرم‌افزار', role: 'software_support',
    roleTitle: 'پشتیبان نرم‌افزار', isActive: true, permissions: [], mustChangePassword: true, passwordHash: 'support-hash',
  }];
  assert.throws(() => updateUsers(users, incoming => { incoming[2].isActive = false; }), /حساب پشتیبان/);
});

test('generic user persistence rejects legacy permissions even if a caller supplies a broad catalogue', () => {
  const users = fixture();
  const incoming = structuredClone(users);
  incoming[1].permissions = [...normalizePermissionSelection(['view_patient_search']), 'view_accounting'];
  assert.throws(() => mergeSafeUserUpdates(
    JSON.stringify(users),
    incoming,
    { userId: 'manager-1', role: 'manager' },
    ALL_PERMISSION_IDS,
  ), /فهرست مجوزها/);
});

test('global feature-lock grant is restricted to the technical manager role', () => {
  const users = fixture();
  users[1].role = 'assistant';
  const incoming = structuredClone(users);
  incoming[1].permissions = normalizePermissionSelection(['view_patient_search', 'manage_features']);
  assert.throws(() => mergeSafeUserUpdates(
    JSON.stringify(users), incoming, { userId: 'manager-1', role: 'manager' }, ALL_PERMISSION_IDS,
  ), /فهرست مجوزها/);
});

test('user permission persistence rejects child grants without every ancestor', () => {
  const users = fixture();
  assert.throws(() => updateUsers(users, incoming => {
    incoming[1].permissions = ['edit_referral_letters'];
  }), /فهرست مجوزها/);
});


test('fixed receptionist permissions cannot be changed through generic user persistence', () => {
  const users = [...fixture(), {
    id: 'receptionist-1', username: 'reception', fullName: 'Clinic Receptionist', role: 'receptionist', roleTitle: 'منشی',
    isActive: true, permissions: normalizePermissionSelection(permissionRegistry.roleTemplates.receptionist),
    mustChangePassword: false, passwordHash: 'receptionist-hash',
  }];
  assert.throws(() => updateUsers(users, incoming => {
    incoming[2].permissions = normalizePermissionSelection(['access_patients_page', 'create_patients']);
  }), /مجوزهای نقش منشی ثابت/);
  const unchanged = updateUsers(users, incoming => {
    incoming[2].permissions = normalizePermissionSelection(permissionRegistry.roleTemplates.receptionist);
  });
  assert.deepEqual(unchanged[2].permissions, normalizePermissionSelection(permissionRegistry.roleTemplates.receptionist));
});
