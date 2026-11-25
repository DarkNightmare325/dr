'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ClinicAuthService, hashPassword, verifyPassword, publicUser, ALL_PERMISSION_IDS } = require('./auth-service.cjs');
const permissionPolicy = require('../shared/permission-policy.json');
const permissionRegistry = require('../shared/permission-registry.json');
const { PERMISSION_SCHEMA_VERSION, normalizePermissionSelection, hasCompletePermissionTree } = require('./permission-migration.cjs');

const TEST_BOOTSTRAP_PASSWORD = 'TestBootstrap!2026';
const TEST_CHANGED_PASSWORD = 'ChangedBootstrap!2026';

function fakeStore(initialUsers = [], initialStaff = []) {
  const values = new Map();
  if (initialUsers.length) values.set('users', JSON.stringify(initialUsers));
  if (initialStaff.length) values.set('staff', JSON.stringify(initialStaff));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    setMany(updates) {
      const before = new Map(values);
      try {
        for (const [key, value] of Object.entries(updates)) {
          if (key === 'audit_changes') {
            const changes = typeof value === 'string' ? JSON.parse(value) : value;
            const existing = values.has('audit') ? JSON.parse(values.get('audit')) : [];
            const byId = new Map(existing.map(record => [record.id, record]));
            for (const record of changes.upsert) byId.set(record.id, record);
            values.set('audit', JSON.stringify([...byId.values()]));
          } else values.set(key, value);
        }
      } catch (error) {
        values.clear();
        for (const [key, value] of before) values.set(key, value);
        throw error;
      }
    },
    users() { return JSON.parse(values.get('users') || '[]'); },
  };
}

async function prepareSupport(service, store, webContentsId) {
  assert.equal(service.ensureBootstrapAccount(), true);
  const users = store.users();
  users[0].passwordHash = await hashPassword(TEST_BOOTSTRAP_PASSWORD);
  store.setItem('users', JSON.stringify(users));
  const support = await service.login({ username: 'blackcaddy', password: TEST_BOOTSTRAP_PASSWORD }, webContentsId);
  assert.equal(support.role, 'software_support');
  assert.equal(support.mustChangePassword, true);
  assert.equal(Object.hasOwn(support, 'passwordHash'), false);
  await service.changeOwnPassword(webContentsId, {
    currentPassword: TEST_BOOTSTRAP_PASSWORD,
    newPassword: TEST_CHANGED_PASSWORD,
    confirmPassword: TEST_CHANGED_PASSWORD,
  });
}

async function setupManager(service, store, input, webContentsId) {
  await prepareSupport(service, store, webContentsId);
  return service.setupFirstManager(input, webContentsId);
}

test('legacy employee account with a unique matching staff record is linked on login', async () => {
  const passwordHash = await hashPassword('LegacyStaffPass!2026');
  const legacyUser = { id: 'usr-legacy', username: 'legacy', fullName: 'مریم قاسمی', role: 'receptionist',
    roleTitle: 'منشی', staffId: null, permissions: [], isActive: true, passwordHash, mustChangePassword: false };
  const store = fakeStore([legacyUser], [{ id: 'staff-legacy', fullName: 'مریم قاسمی', role: 'receptionist', status: 'active' }]);
  const service = new ClinicAuthService({ store });
  const loggedIn = await service.login({ username: 'legacy', password: 'LegacyStaffPass!2026' }, 51);
  assert.equal(loggedIn.staffId, 'staff-legacy');
  assert.equal(store.users()[0].staffId, 'staff-legacy');
});

test('linked user cannot log in or retain a session after their staff record becomes inactive', async () => {
  const staff = [{ id: 'staff-1', fullName: 'مریم قاسمی', role: 'receptionist', status: 'active' }];
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'owner', fullName: 'مدیر مطب', password: 'StrongOwnerPass!2026' }, 41);
  store.setItem('staff', JSON.stringify(staff));
  await service.createUser(41, { username: 'maryam', fullName: 'مریم قاسمی', role: 'receptionist', roleTitle: 'منشی', staffId: 'staff-1', permissions: [], password: 'StrongStaffPass!2026' });
  assert.ok(await service.login({ username: 'maryam', password: 'StrongStaffPass!2026' }, 42));
  store.setItem('staff', JSON.stringify([{ ...staff[0], fullName: 'مریم جدید' }]));
  assert.ok(service.getSessionUser(42));
  store.setItem('staff', JSON.stringify([{ ...staff[0], status: 'inactive' }]));
  assert.equal(service.getSessionUser(42), null);
  assert.equal(await service.login({ username: 'maryam', password: 'StrongStaffPass!2026' }, 43), null);
});

test('user creation requires one active staff record with matching role and name', async () => {
  const staff = [{ id: 'staff-1', fullName: 'مریم قاسمی', role: 'receptionist', status: 'active' }];
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, {
    username: 'owner', fullName: 'مدیر مطب', password: 'StrongOwnerPass!2026',
  }, 31);
  store.setItem('staff', JSON.stringify(staff));

  await assert.rejects(() => service.createUser(31, {
    username: 'maryam', fullName: 'مریم قاسمی', role: 'receptionist', roleTitle: 'منشی',
    staffId: 'missing', permissions: [], password: 'StrongStaffPass!2026',
  }), /اتصال یکتای حساب به پرسنل/);
  await assert.rejects(() => service.createUser(31, {
    username: 'maryam', fullName: 'نام متفاوت', role: 'receptionist', roleTitle: 'منشی',
    staffId: 'staff-1', permissions: [], password: 'StrongStaffPass!2026',
  }), /اتصال یکتای حساب به پرسنل/);
  const created = await service.createUser(31, {
    username: 'maryam', fullName: 'مریم قاسمی', role: 'receptionist', roleTitle: 'منشی',
    staffId: 'staff-1', permissions: [], password: 'StrongStaffPass!2026',
  });
  assert.equal(created.staffId, 'staff-1');
});

test('hashes passwords with bounded PBKDF2-SHA256 parameters', async () => {
  const encoded = await hashPassword('StrongClinicPass!2026');
  assert.match(encoded, /^pbkdf2\$600000\$/);
  assert.equal(await verifyPassword('StrongClinicPass!2026', encoded), true);
  assert.equal(await verifyPassword('wrong-password', encoded), false);
  assert.equal(await verifyPassword('x', encoded), false);
});

test('rejects malformed password hashes and hostile work factors', async () => {
  for (const value of ['', 'pbkdf2$1$c2FsdA==$aGFzaA==', 'pbkdf2$999999999$c2FsdA==$aGFzaA==',
    'pbkdf2$600000$!!!!$aGFzaA==', 'pbkdf2$600000$c2FsdA==$aGFzaA==', 'scrypt$600000$c2FsdA==$aGFzaA==']) {
    assert.equal(await verifyPassword('anything', value), false);
  }
  await assert.rejects(() => hashPassword('1234'), RangeError);
  const minimumLengthHash = await hashPassword('12345');
  assert.equal(await verifyPassword('12345', minimumLengthHash), true);
});

test('fresh install provisions exactly one restricted support account and requires password rotation', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  assert.equal(service.ensureBootstrapAccount(), true);
  assert.equal(service.ensureBootstrapAccount(), false);
  const account = store.users();
  assert.equal(account.length, 1);
  assert.equal(account[0].username, 'blackcaddy');
  assert.equal(account[0].role, 'software_support');
  assert.deepEqual(account[0].permissions, []);
  assert.equal(account[0].mustChangePassword, true);
  assert.equal(Object.hasOwn(publicUser(account[0]), 'passwordHash'), false);
  account[0].passwordHash = await hashPassword(TEST_BOOTSTRAP_PASSWORD);
  store.setItem('users', JSON.stringify(account));
  await service.login({ username: 'BLACKCADDY', password: TEST_BOOTSTRAP_PASSWORD }, 21);
  assert.throws(() => service.requireSession(21), /ابتدا رمز عبور اختصاصی/);
  await service.changeOwnPassword(21, {
    currentPassword: TEST_BOOTSTRAP_PASSWORD,
    newPassword: TEST_CHANGED_PASSWORD,
    confirmPassword: TEST_CHANGED_PASSWORD,
  });
  assert.equal(service.getSessionUser(21).mustChangePassword, false);
  assert.throws(() => service.requireManager(21), /فقط برای مدیر مطب/);
});

test('auth status identifies a genuinely empty licensed store as first run', () => {
  const store = fakeStore();
  store.setItem('users', JSON.stringify([]));
  const service = new ClinicAuthService({ store });
  assert.deepEqual(service.getStatus(), {
    hasUsers: false,
    hasClinicData: false,
    requiresFirstRun: true,
  });
});

test('auth status requires recovery when clinic data exists without users', () => {
  const store = fakeStore();
  store.setItem('users', JSON.stringify([]));
  store.setItem('patients', JSON.stringify([]));
  const service = new ClinicAuthService({ store });
  assert.deepEqual(service.getStatus(), {
    hasUsers: false,
    hasClinicData: true,
    requiresFirstRun: false,
  });
});

test('licensed fresh installation can create its first manager without a bootstrap account', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  const manager = await service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'FreshOwnerPassword!2026',
  }, 17);
  assert.equal(manager.role, 'manager');
  assert.equal(store.users().length, 1);
  assert.equal(store.users()[0].username, 'owner');
  assert.equal(service.requireManager(17).userId, manager.id);
});

test('manager receives every registered permission in storage, renderer profile and IPC session', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  const manager = await service.setupFirstManager({
    username: 'owner',
    fullName: 'Clinic Owner',
    password: 'FreshOwnerPassword!2026',
  }, 171);
  assert.deepEqual(manager.permissions, ALL_PERMISSION_IDS);
  assert.deepEqual(store.users()[0].permissions, ALL_PERMISSION_IDS);
  assert.deepEqual(service.requireSession(171).permissions, ALL_PERMISSION_IDS);
  assert.equal(store.users()[0].permissionSchemaVersion, PERMISSION_SCHEMA_VERSION);
  assert.equal(ALL_PERMISSION_IDS.length, Object.keys(permissionRegistry.permissions).length);
  for (const permission of ['export_inventory', 'view_inventory_transactions', 'print_payroll', 'create_zero_discount_receipts']) {
    assert.ok(ALL_PERMISSION_IDS.includes(permission));
  }
});

test('secure account creation cannot create another manager or a software support identity', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'FreshOwnerPassword!2026',
  }, 173);
  for (const role of ['manager', 'software_support']) {
    await assert.rejects(() => service.createUser(173, {
      username: 'secondowner',
      fullName: 'Second Owner',
      role,
      roleTitle: 'مدیر',
      staffId: 'staff-manager',
      permissions: [],
      password: 'StrongStaffPass!2026',
    }), /ساخت حساب مدیر/);
  }
});

test('secure account creation rejects manager-only, unavailable and system-only permissions', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'FreshOwnerPassword!2026',
  }, 172);
  store.setItem('staff', JSON.stringify([{
    id: 'assistant-1', fullName: 'Assistant', role: 'assistant', status: 'active',
  }]));
  const rejectedPermissions = [
    permissionPolicy.managerOnly[0],
    permissionPolicy.unavailable.find(id => permissionRegistry.permissions[id]),
    (permissionPolicy.systemOnly || []).find(id => permissionRegistry.permissions[id]),
  ].filter(Boolean);
  for (const permission of rejectedPermissions) {
    await assert.rejects(() => service.createUser(172, {
      username: 'assistant-test',
      fullName: 'Assistant',
      role: 'assistant',
      roleTitle: 'دستیار',
      staffId: 'assistant-1',
      permissions: [permission],
      password: 'StrongStaffPass!2026',
    }), /معتبر نیست/);
  }
});

test('licensed first-run migration removes only the unchanged built-in support identity', () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  service.ensureBootstrapAccount();
  assert.equal(service.prepareLicensedFirstRun(), true);
  assert.deepEqual(store.users(), []);
  assert.equal(service.prepareLicensedFirstRun(), false);
});

test('untouched legacy bootstrap account migrates directly to first manager setup', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  assert.equal(service.ensureBootstrapAccount(), true);
  assert.equal(service.prepareLicensedFirstRun(), true);
  assert.deepEqual(store.users(), []);
  const manager = await service.setupFirstManager({
    username: 'clinic.owner', fullName: 'Clinic Owner', password: 'SecureOwnerPassword!2026',
  }, 19);
  assert.equal(manager.role, 'manager');
  assert.equal(manager.username, 'clinic.owner');
  assert.equal(service.requireManager(19).userId, manager.id);
});

test('licensed first-manager setup refuses to run when clinic data already exists', async () => {
  const store = fakeStore();
  store.setItem('patients', '[]');
  const service = new ClinicAuthService({ store });
  await assert.rejects(() => service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'FreshOwnerPassword!2026',
  }, 18), /اطلاعات قبلی/);
});

test('support account is replaced by the first manager only after password change', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await prepareSupport(service, store, 10);
  const manager = await service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'StrongClinicPass!2026',
  }, 10);
  assert.equal(manager.role, 'manager');
  assert.equal(Object.hasOwn(manager, 'passwordHash'), false);
  assert.deepEqual(store.users().map(({ username, role }) => ({ username, role })), [{ username: 'owner', role: 'manager' }]);
  assert.equal(service.requireManager(10).userId, manager.id);
  await assert.rejects(() => service.setupFirstManager({
    username: 'second', fullName: 'Second Owner', password: 'AnotherStrongPass!2026',
  }, 11), /راه‌اندازی مدیر فقط/);
});

test('manager setup cannot replace a provisioned support account without its authenticated session', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  assert.equal(service.ensureBootstrapAccount(), true);
  await assert.rejects(() => service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'StrongClinicPass!2026',
  }, 10), /راه‌اندازی مدیر فقط/);
});

test('bootstrap account is never added to a database containing existing clinic data', async () => {
  const store = fakeStore();
  store.setItem('patients', '[]');
  const service = new ClinicAuthService({ store });
  assert.equal(service.ensureBootstrapAccount(), false);
  assert.deepEqual(store.users(), []);
  await assert.rejects(() => service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'StrongClinicPass!2026',
  }, 10), /شامل اطلاعات قبلی/);
});

test('login grants a session only after active-user password verification', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  const manager = await setupManager(service, store, {
    username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026',
  }, 10);
  service.logout(10);
  assert.equal(await service.login({ username: 'admin', password: 'wrong' }, 11), null);
  assert.throws(() => service.requireSession(11), /ورود معتبر/);
  const signedIn = await service.login({ username: 'ADMIN', password: 'StrongClinicPass!2026' }, 11);
  assert.equal(signedIn.username, 'admin');
  assert.equal(Object.hasOwn(signedIn, 'passwordHash'), false);
  assert.equal(service.requireManager(11).userId, manager.id);
});

test('sessions are renderer-scoped and logout revokes access', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  assert.throws(() => service.requireSession(12), /ورود معتبر/);
  service.logout(10);
  assert.throws(() => service.requireSession(10), /ورود معتبر/);
});

test('inactive users cannot authenticate and active-session revocation is immediate', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  const users = store.users();
  users[0].isActive = false;
  store.setItem('users', JSON.stringify(users));
  assert.throws(() => service.requireSession(10), /غیرفعال شده/);
  assert.equal(await service.login({ username: 'admin', password: 'StrongClinicPass!2026' }, 11), null);
});

test('password change requires the current password and updates the stored hash', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  const updated = await service.changeOwnPassword(10, {
    currentPassword: 'StrongClinicPass!2026', newPassword: 'ReplacementPassword!2026',
    confirmPassword: 'ReplacementPassword!2026',
  });
  assert.equal(updated.mustChangePassword, false);
  assert.equal(await verifyPassword('ReplacementPassword!2026', store.users()[0].passwordHash), true);
  await assert.rejects(() => service.changeOwnPassword(10, {
    currentPassword: 'StrongClinicPass!2026', newPassword: 'ThirdPassword!2026',
    confirmPassword: 'ThirdPassword!2026',
  }), /رمز عبور فعلی صحیح نیست/);
});

test('manager-only user creation hashes passwords in the main process and never returns hashes', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  store.setItem('staff', JSON.stringify([{ id: 'staff-1', status: 'active', role: 'receptionist', fullName: 'Clinic Secretary' }]));
  const created = await service.createUser(10, {
    username: 'secretary', fullName: 'Clinic Secretary', role: 'receptionist', roleTitle: 'منشی', staffId: 'staff-1',
    permissions: [], password: 'SecretaryPass!2026',
  });
  assert.equal(created.username, 'secretary');
  assert.equal(Object.hasOwn(created, 'passwordHash'), false);
  assert.equal(await verifyPassword('SecretaryPass!2026', store.users()[1].passwordHash), true);
  await assert.rejects(() => service.createUser(11, {
    username: 'intruder', fullName: 'Intruder', role: 'assistant', roleTitle: 'دستیار', staffId: 'staff-1',
    permissions: [], password: 'IntruderPass!2026',
  }), /ورود معتبر/);
  await assert.rejects(() => service.createUser(10, {
    username: 'manager2', fullName: 'Second Manager', role: 'manager', roleTitle: 'مدیر',
    permissions: [], password: 'ManagerPass!2026',
  }), /ساخت حساب مدیر/);
});

test('manager password reset revokes target sessions and requires a new login', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  store.setItem('staff', JSON.stringify([{ id: 'doctor-1', status: 'active', role: 'doctor', fullName: 'Clinic Doctor' }]));
  const target = await service.createUser(10, {
    username: 'doctor1', fullName: 'Clinic Doctor', role: 'doctor', roleTitle: 'پزشک',
    permissions: [], password: 'DoctorPass!2026',
  });
  await service.login({ username: 'doctor1', password: 'DoctorPass!2026' }, 11);
  const reset = await service.resetUserPassword(10, target.id, 'ReplacementDoctor!2026');
  assert.equal(reset.mustChangePassword, true);
  assert.throws(() => service.requireSession(11), /ورود معتبر/);
  assert.equal(await verifyPassword('ReplacementDoctor!2026', store.users()[1].passwordHash), true);
});

test('users with a temporary password can change it but cannot access clinic records first', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  store.setItem('staff', JSON.stringify([{ id: 'doctor-new', status: 'active', role: 'doctor', fullName: 'New Doctor' }]));
  const user = await service.createUser(10, {
    username: 'newdoctor', fullName: 'New Doctor', role: 'doctor', roleTitle: 'پزشک',
    permissions: [], password: 'TemporaryPass!2026',
  });
  await service.login({ username: 'newdoctor', password: 'TemporaryPass!2026' }, 11);
  assert.equal(service.getSessionUser(11).mustChangePassword, true);
  assert.throws(() => service.requireSession(11), /ابتدا رمز عبور اختصاصی/);
  await service.changeOwnPassword(11, {
    currentPassword: 'TemporaryPass!2026', newPassword: 'PersonalPassword!2026',
    confirmPassword: 'PersonalPassword!2026',
  });
  assert.equal(service.getSessionUser(11).mustChangePassword, false);
  assert.equal(service.requireSession(11).userId, user.id);
});

test('failed re-authentication revokes an existing session and throttles repeated guesses', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, { username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  assert.equal(await service.login({ username: 'admin', password: 'wrong-password' }, 10), null);
  assert.throws(() => service.requireSession(10), /ورود معتبر/);
  for (let index = 0; index < 4; index += 1) {
    assert.equal(await service.login({ username: 'admin', password: 'wrong-password' }, 11), null);
  }
  assert.equal(await service.login({ username: 'admin', password: 'wrong-password' }, 11), null);
  assert.equal(await service.login({ username: 'admin', password: 'StrongClinicPass!2026' }, 11), null);
  assert.throws(() => service.requireSession(11), /ورود معتبر/);
});

test('application restart discards renderer sessions but preserves the manager account', async () => {
  const store = fakeStore();
  const firstProcess = new ClinicAuthService({ store });
  const manager = await setupManager(firstProcess, store, {
    username: 'clinic.owner', fullName: 'Clinic Owner', password: 'RestartSafePass!2026',
  }, 41);
  assert.equal(firstProcess.requireManager(41).userId, manager.id);
  const restartedProcess = new ClinicAuthService({ store });
  assert.throws(() => restartedProcess.requireSession(41), /ورود معتبر/);
  assert.equal(restartedProcess.getStatus().hasUsers, true);
  assert.deepEqual(restartedProcess.readUsers().map(user => user.username), ['clinic.owner']);
  await assert.rejects(() => restartedProcess.setupFirstManager({
    username: 'replacement.owner', fullName: 'Replacement Owner', password: 'AnotherRestartPass!2026',
  }, 43), /راه‌اندازی مدیر فقط/);
  const signedIn = await restartedProcess.login({ username: 'CLINIC.OWNER', password: 'RestartSafePass!2026' }, 42);
  assert.equal(signedIn.id, manager.id);
  assert.equal(restartedProcess.requireManager(42).userId, manager.id);
});

test('concurrent first-run setup attempts cannot create multiple manager accounts', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await prepareSupport(service, store, 51);
  const attempts = await Promise.allSettled([
    service.setupFirstManager({ username: 'first.owner', fullName: 'First Owner', password: 'FirstOwnerPass!2026' }, 51),
    service.setupFirstManager({ username: 'second.owner', fullName: 'Second Owner', password: 'SecondOwnerPass!2026' }, 51),
  ]);
  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter(result => result.status === 'rejected').length, 1);
  assert.equal(store.users().length, 1);
  assert.equal(store.users()[0].role, 'manager');
});


test('more than three wrong bootstrap passwords lock every account on the device until support unlock', async () => {
  const store = fakeStore();
  let failures = 0;
  let locked = false;
  const security = {
    isLocked: () => locked,
    recordSupportFailure: () => { failures += 1; if (failures >= 4) locked = true; },
    recordSupportSuccess: () => { failures = 0; },
  };
  const service = new ClinicAuthService({ store, security });
  service.ensureBootstrapAccount();
  const users = store.users();
  users[0].passwordHash = await hashPassword(TEST_BOOTSTRAP_PASSWORD);
  users.push({
    id: 'usr_manager_existing', username: 'clinicadmin', fullName: 'Clinic Manager', role: 'manager',
    roleTitle: 'مدیر', permissions: [], isActive: true,
    passwordHash: await hashPassword('ClinicManagerPass!2026'), mustChangePassword: false,
  });
  store.setItem('users', JSON.stringify(users));
  for (let index = 0; index < 4; index += 1) {
    assert.equal(await service.login({ username: 'blackcaddy', password: 'incorrect-support-password' }, 60 + index), null);
  }
  assert.equal(failures, 4);
  assert.equal(service.loginAttempts.size > 0, true);
  assert.equal(await service.login({ username: 'clinicadmin', password: 'ClinicManagerPass!2026' }, 70), null);
  assert.throws(() => service.requireSession(70), /قفل امنیتی/);
});

test('wrong passwords for ordinary users do not consume the support-device lock budget', async () => {
  const store = fakeStore();
  let failures = 0;
  const security = {
    isLocked: () => false,
    recordSupportFailure: () => { failures += 1; },
    recordSupportSuccess: () => { failures = 0; },
  };
  const service = new ClinicAuthService({ store, security });
  service.ensureBootstrapAccount();
  const users = store.users();
  users[0].passwordHash = await hashPassword(TEST_BOOTSTRAP_PASSWORD);
  users.push({
    id: 'usr_manager_existing', username: 'clinicadmin', fullName: 'Clinic Manager', role: 'manager',
    roleTitle: 'مدیر', permissions: [], isActive: true,
    passwordHash: await hashPassword('ClinicManagerPass!2026'), mustChangePassword: false,
  });
  store.setItem('users', JSON.stringify(users));
  assert.equal(await service.login({ username: 'clinicadmin', password: 'wrong-password' }, 80), null);
  assert.equal(failures, 0);
  assert.equal(await service.login({ username: 'blackcaddy', password: TEST_BOOTSTRAP_PASSWORD }, 81) !== null, true);
  assert.equal(failures, 0);
});

test('insurance_manager is a distinct role and new accounts require an active staff link',async()=>{
 const store=fakeStore();const service=new ClinicAuthService({store});
 await setupManager(service,store,{username:'admin',fullName:'Clinic Manager',password:'StrongClinicPass!2026'},10);
 store.setItem('staff',JSON.stringify([{id:'insurance-staff',status:'active',role:'insurance_manager',fullName:'Insurance Operator'}]));
 const created=await service.createUser(10,{username:'insurer',fullName:'Insurance Operator',role:'insurance_manager',roleTitle:'مسئول بیمه',staffId:'insurance-staff',permissions:[],password:'InsurancePass!2026'});
 assert.equal(created.role,'insurance_manager');assert.equal(created.staffId,'insurance-staff');assert.equal(store.users()[1].permissionSchemaVersion,PERMISSION_SCHEMA_VERSION);
 await assert.rejects(()=>service.createUser(10,{username:'duplicateinsurer',fullName:'Insurance Operator',role:'insurance_manager',roleTitle:'مسئول بیمه',staffId:'insurance-staff',permissions:[],password:'AnotherInsurancePass!2026'}),/قبلاً یک حساب کاربری متصل/);
 await assert.rejects(()=>service.createUser(10,{username:'missingstaff',fullName:'No Staff',role:'assistant',roleTitle:'دستیار',permissions:[],password:'AssistantPass!2026'}),/پرسنل فعال/);
 await service.logout(10);
 await service.login({username:'insurer',password:'InsurancePass!2026'},11);
 assert.deepEqual(service.getSessionUser(11).permissions,[]);
 await service.logout(11);
 await service.login({username:'insurer',password:'InsurancePass!2026'},12);
 assert.deepEqual(service.getSessionUser(12).permissions,[]);

});
test('account creation rejects duplicate and unknown permission IDs',async()=>{
 const store=fakeStore();const service=new ClinicAuthService({store});
 await setupManager(service,store,{username:'admin',fullName:'Clinic Manager',password:'StrongClinicPass!2026'},10);
 store.setItem('staff',JSON.stringify([{id:'staff-1',status:'active',role:'assistant',fullName:'Operator'}]));
 const base={username:'operator',fullName:'Operator',role:'assistant',roleTitle:'دستیار',staffId:'staff-1',password:'OperatorPass!2026'};
 await assert.rejects(()=>service.createUser(10,{...base,permissions:['view_patients','view_patients']}),/مجوزها/);
 await assert.rejects(()=>service.createUser(10,{...base,permissions:['unknown_permission']}),/مجوزها/);
});

test('new user links automatically only to one exact active staff member with the same role', async () => {
 const store=fakeStore();
 const service=new ClinicAuthService({store});
 await setupManager(service,store,{username:'admin',fullName:'Clinic Manager',password:'StrongClinicPass!2026'},10);
 store.setItem('staff',JSON.stringify([{id:'doctor-staff',status:'active',role:'doctor',fullName:'Clinic Doctor'}]));
 const created=await service.createUser(10,{username:'doctor',fullName:'Clinic Doctor',role:'doctor',roleTitle:'پزشک',permissions:[],password:'DoctorPass!2026'});
 assert.equal(created.staffId,'doctor-staff');
});


test('insurance manager staff can be linked to an insurance_manager account', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, {
    username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026',
  }, 10);
  store.setItem('staff', JSON.stringify([{
    id: 'insurance-staff-1', status: 'active', role: 'insurance_manager', fullName: 'Insurance Manager',
  }]));
  const created = await service.createUser(10, {
    username: 'insmanager', fullName: 'Insurance Manager', role: 'insurance_manager',
    roleTitle: 'مسئول بیمه', staffId: 'insurance-staff-1',
    permissions: [], password: 'InsurancePass!2026',
  });
  assert.equal(created.role, 'insurance_manager');
  assert.equal(created.staffId, 'insurance-staff-1');
  assert.equal(store.users()[1].staffId, 'insurance-staff-1');
});


test('new login accounts cannot be created with unregistered legacy role identifiers', async () => {
  const staff = [
    { id: 'legacy-accountant', fullName: 'Legacy Accountant', role: 'legacy_accountant', status: 'active' },
    { id: 'legacy-tech', fullName: 'Legacy Technical Manager', role: 'legacy_tech_admin', status: 'active' },
  ];
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, {
    username: 'owner', fullName: 'مدیر مطب', password: 'StrongOwnerPass!2026',
  }, 81);
  store.setItem('staff', JSON.stringify(staff));

  for (const [role, fullName, staffId] of [
    ['legacy_accountant', 'Legacy Accountant', 'legacy-accountant'],
    ['legacy_tech_admin', 'Legacy Technical Manager', 'legacy-tech'],
  ]) {
    await assert.rejects(() => service.createUser(81, {
      username: role, fullName, role, roleTitle: role, staffId,
      permissions: [], password: 'StrongStaffPass!2026',
    }), /اطلاعات حساب کاربری معتبر نیست/);
  }
});

test('employee role templates are populated, role-safe, and include every required permission-tree parent', () => {
  const forbidden = new Set([
    ...permissionPolicy.managerOnly,
    ...permissionPolicy.unavailable,
    ...(permissionPolicy.systemOnly || []),
  ]);
  const { ACTIVE_PERMISSION_IDS, normalizePermissionSelection, hasCompletePermissionTree } = require('./permission-migration.cjs');
  for (const [role, permissions] of Object.entries(permissionRegistry.roleTemplates)) {
    assert.ok(permissionRegistry.roles[role], 'role must be registered: ' + role);
    assert.ok(!['manager', 'software_support'].includes(role), 'internal role must not have a staff template');
    assert.ok(Array.isArray(permissions), 'role template must be an array: ' + role);
    assert.ok(permissions.length > 0, 'every assignable role must have a useful suggested template: ' + role);
    assert.equal(new Set(permissions).size, permissions.length, 'role template must not contain duplicates: ' + role);
    assert.ok(hasCompletePermissionTree(permissions), 'role template must include every parent: ' + role);
    assert.deepEqual(normalizePermissionSelection(permissions), permissions, 'role template must already be normalized: ' + role);
    for (const permission of permissions) {
      assert.ok(ALL_PERMISSION_IDS.includes(permission), 'unknown permission in ' + role + ': ' + permission);
      assert.ok(ACTIVE_PERMISSION_IDS.includes(permission), 'inactive permission in ' + role + ': ' + permission);
      assert.ok(!forbidden.has(permission), 'non-delegable permission in ' + role + ': ' + permission);
      const allowedRoles = permissionPolicy.roleRestricted?.[permission];
      assert.ok(!Array.isArray(allowedRoles) || allowedRoles.includes(role), 'role-restricted permission leaked into ' + role + ': ' + permission);
    }
  }
  assert.deepEqual(permissionRegistry.roleTemplates.tech_admin, ['manage_features']);
});

test('role templates are practical starting points but do not grant high-risk or unrelated administration', () => {
  const templates = permissionRegistry.roleTemplates;
  assert.ok(templates.receptionist.includes('create_appointments'));
  assert.ok(templates.receptionist.includes('create_payments'));
  assert.ok(templates.receptionist.includes('pay_installments'));
  assert.ok(!templates.receptionist.includes('view_all_installments'));
  assert.ok(!templates.receptionist.includes('view_national_id'));
  assert.ok(templates.doctor.includes('create_treatments'));
  assert.ok(templates.doctor.includes('view_patient_medical_history'));
  assert.ok(!templates.doctor.includes('view_financial_balance'));
  assert.ok(templates.assistant.includes('view_dental_chart'));
  assert.ok(!templates.assistant.includes('edit_dental_chart'));
  assert.ok(templates.insurance_manager.includes('submit_insurance_claims'));
  assert.ok(templates.insurance_manager.includes('edit_referral_letters'));
  assert.ok(!templates.insurance_manager.includes('receive_insurance_payments'));
  assert.ok(templates.accountant.includes('view_accounting'));
  assert.ok(templates.accountant.includes('view_all_payments'));
  assert.ok(!templates.accountant.includes('delete_payments'));
});

test('secure account creation applies the role template only when no custom permissions are supplied', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, {
    username: 'owner', fullName: 'Clinic Owner', password: 'FreshOwnerPassword!2026',
  }, 197);
  store.setItem('staff', JSON.stringify([
    { id: 'staff-default', fullName: 'Default Receptionist', role: 'receptionist', status: 'active' },
    { id: 'staff-custom', fullName: 'Custom Receptionist', role: 'receptionist', status: 'active' },
  ]));
  const suggested = await service.createUser(197, {
    username: 'default.receptionist', fullName: 'Default Receptionist',
    role: 'receptionist', roleTitle: 'منشی', staffId: 'staff-default',
    password: 'StrongStaffPass!2026',
  });
  const customPermissions = ['access_patients_page', 'create_patients'];
  const custom = await service.createUser(197, {
    username: 'custom.receptionist', fullName: 'Custom Receptionist',
    role: 'receptionist', roleTitle: 'منشی', staffId: 'staff-custom',
    permissions: customPermissions, password: 'StrongStaffPass!2026',
  });
  assert.deepEqual(suggested.permissions, permissionRegistry.roleTemplates.receptionist);
  assert.deepEqual(custom.permissions, customPermissions);
  assert.notDeepEqual(suggested.permissions, custom.permissions);
});

test('secure account creation accepts registered employee roles accountant and tech_admin', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'owner', fullName: 'Clinic Owner', password: 'FreshOwnerPassword!2026',
  }, 198);
  store.setItem('staff', JSON.stringify([
    { id: 'staff-accountant', fullName: 'Test Accountant', role: 'accountant', status: 'active' },
    { id: 'staff-tech', fullName: 'Test Technical Manager', role: 'tech_admin', status: 'active' },
  ]));

  for (const [role, fullName, staffId, username] of [
    ['accountant', 'Test Accountant', 'staff-accountant', 'accountant.test'],
    ['tech_admin', 'Test Technical Manager', 'staff-tech', 'tech.test'],
  ]) {
    const user = await service.createUser(198, {
      username, fullName, role, roleTitle: role === 'accountant' ? 'حسابدار' : 'مسئول فنی',
      staffId, permissions: permissionRegistry.roleTemplates[role], password: 'StrongStaffPass!2026',
    });
    assert.equal(user.role, role);
    assert.deepEqual(user.permissions, permissionRegistry.roleTemplates[role]);
  }
  assert.equal(store.users().length, 3);
});

test('receptionist role receives a usable, limited starting template', () => {
  const permissions = permissionRegistry.roleTemplates.receptionist;
  assert.ok(permissions.includes('access_patients_page'));
  assert.ok(permissions.includes('access_appointments_page'));
  assert.ok(permissions.includes('access_payments_page'));
  assert.ok(permissions.includes('view_patient_installments'));
  assert.equal(permissions.includes('view_all_installments'), false);
  assert.equal(permissions.includes('view_national_id'), false);
});

test('legacy permissions on a stored employee are filtered before creating an authenticated session', async () => {
  const passwordHash = await hashPassword('LegacyStaffPass!2026');
  const store = fakeStore([{
    id: 'legacy-employee', username: 'legacy', fullName: 'کارمند قدیمی',
    role: 'receptionist', roleTitle: 'منشی', staffId: 'staff-legacy',
    permissions: ['access_patients_page', 'view_patient_search', 'view_patients', 'view_treatments', 'manage_settings'],
    permissionSchemaVersion: PERMISSION_SCHEMA_VERSION,
    isActive: true, mustChangePassword: false, passwordHash,
  }], [{
    id: 'staff-legacy', fullName: 'کارمند قدیمی', role: 'receptionist', status: 'active',
  }]);
  const service = new ClinicAuthService({ store });
  const loggedIn = await service.login({ username: 'legacy', password: 'LegacyStaffPass!2026' }, 991);
  assert.ok(loggedIn);
  assert.deepEqual(loggedIn.permissions, normalizePermissionSelection(['access_patients_page', 'view_patient_search', 'view_patients', 'view_treatments']));
  assert.deepEqual(service.requireSession(991).permissions, loggedIn.permissions);
});

test('only a technical manager account can receive the global feature-lock permission', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await setupManager(service, store, {
    username: 'owner', fullName: 'مدیر مطب', password: 'StrongOwnerPass!2026',
  }, 703);
  store.setItem('staff', JSON.stringify([
    { id: 'staff-tech', fullName: 'مسئول فنی', role: 'tech_admin', status: 'active' },
    { id: 'staff-assistant', fullName: 'دستیار', role: 'assistant', status: 'active' },
  ]));
  await assert.rejects(() => service.createUser(703, {
    username: 'assistant', fullName: 'دستیار', role: 'assistant', roleTitle: 'دستیار',
    staffId: 'staff-assistant', permissions: ['manage_features'], password: 'StrongPass!2026',
  }), /فهرست مجوزها/);
  const created = await service.createUser(703, {
    username: 'techadmin', fullName: 'مسئول فنی', role: 'tech_admin', roleTitle: 'مسئول فنی',
    staffId: 'staff-tech', permissions: ['manage_features'], password: 'StrongPass!2026',
  });
  assert.deepEqual(created.permissions, ['manage_features']);
});


test('recovery reset updates only the manager password hash and appends an audit event atomically', async () => {
  const originalManager = {
    id: 'usr_manager_recovery', username: 'owner', fullName: 'Clinic Owner', role: 'manager',
    roleTitle: 'مدیر مطب', permissions: ALL_PERMISSION_IDS, isActive: true,
    passwordHash: await hashPassword('PreviousOwnerPass!2026'), mustChangePassword: false,
  };
  const store = fakeStore([originalManager]);
  const preserved = {
    patients: JSON.stringify([{ id: 'patient-1', fileNumber: 1 }]),
    treatments: JSON.stringify([{ id: 'treatment-1', fileNumber: 1 }]),
    payments: JSON.stringify([{ id: 'payment-1', fileNumber: 1 }]),
    tariffs: JSON.stringify([{ id: 'tariff-1', version: '1405-V1' }]),
  };
  for (const [key, value] of Object.entries(preserved)) store.setItem(key, value);
  const service = new ClinicAuthService({ store });
  const auditEvent = {
    id: 'recovery-event-1',
    timestampJalali: '1405/09/05 - 12:00',
    actorId: 'system-recovery',
    actorName: 'بازیابی امن مطب',
    module: 'امنیت و بازیابی',
    action: 'بازنشانی رمز مدیر با کد بازیابی',
    target: 'حساب مدیر مطب',
    details: 'رمز تغییر کرد؛ داده‌های مطب حفظ شدند.',
    outcome: 'success',
  };

  const recovered = await service.recoverManagerPassword('OWNER', 'NewOwnerPass!2026', auditEvent);

  assert.equal(recovered.id, originalManager.id);
  assert.equal(await verifyPassword('NewOwnerPass!2026', store.users()[0].passwordHash), true);
  assert.equal(await verifyPassword('PreviousOwnerPass!2026', store.users()[0].passwordHash), false);
  assert.equal(store.users()[0].mustChangePassword, false);
  for (const [key, value] of Object.entries(preserved)) assert.equal(store.getItem(key), value);
  assert.deepEqual(JSON.parse(store.getItem('audit')), [auditEvent]);
});

test('recovery password reset rejects a missing manager and does not change clinic data', async () => {
  const store = fakeStore([]);
  store.setItem('patients', JSON.stringify([{ id: 'patient-1' }]));
  const service = new ClinicAuthService({ store });
  const event = {
    id: 'recovery-event-2', timestampJalali: '1405/09/05', actorId: 'system',
    actorName: 'بازیابی', action: 'بازنشانی رمز',
  };
  await assert.rejects(() => service.recoverManagerPassword('missing', 'NewOwnerPass!2026', event), /نام کاربری مدیر/);
  assert.equal(store.getItem('patients'), JSON.stringify([{ id: 'patient-1' }]));
});
