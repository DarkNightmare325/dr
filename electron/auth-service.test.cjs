'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ClinicAuthService, hashPassword, verifyPassword, publicUser } = require('./auth-service.cjs');

function fakeStore(initialUsers = []) {
  const values = new Map([['users', JSON.stringify(initialUsers)]]);
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    users() { return JSON.parse(values.get('users')); },
  };
}

test('hashes passwords with bounded PBKDF2-SHA256 parameters', async () => {
  const encoded = await hashPassword('StrongClinicPass!2026');
  assert.match(encoded, /^pbkdf2\$600000\$/);
  assert.equal(await verifyPassword('StrongClinicPass!2026', encoded), true);
  assert.equal(await verifyPassword('wrong-password', encoded), false);
  assert.equal(await verifyPassword('x', encoded), false);
});

test('rejects malformed password hashes and hostile work factors', async () => {
  for (const value of [
    '',
    'pbkdf2$1$c2FsdA==$aGFzaA==',
    'pbkdf2$999999999$c2FsdA==$aGFzaA==',
    'pbkdf2$600000$!!!!$aGFzaA==',
    'pbkdf2$600000$c2FsdA==$aGFzaA==',
    'scrypt$600000$c2FsdA==$aGFzaA==',
  ]) {
    assert.equal(await verifyPassword('anything', value), false);
  }
  await assert.rejects(() => hashPassword('short'), RangeError);
});

test('fresh installation provisions only a restricted bootstrap account and requires password rotation before manager setup', async () => {
  const values = new Map();
  const store = {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    users() { return JSON.parse(values.get('users')); },
  };
  const service = new ClinicAuthService({ store });
  assert.equal(service.ensureBootstrapAccount(), true);
  const bootstrap = store.users();
  assert.equal(bootstrap.length, 1);
  assert.equal(bootstrap[0].username, 'blackcaddy');
  assert.equal(bootstrap[0].role, 'software_support');
  assert.deepEqual(bootstrap[0].permissions, []);
  assert.equal(bootstrap[0].mustChangePassword, true);
  assert.equal(Object.hasOwn(publicUser(bootstrap[0]), 'passwordHash'), false);

  // Use a test-only replacement hash so the real bootstrap credential never enters the repository.
  bootstrap[0].passwordHash = await hashPassword('SupportTestPassword!2026');
  store.setItem('users', JSON.stringify(bootstrap));
  const signedIn = await service.login({ username: 'blackcaddy', password: 'SupportTestPassword!2026' }, 31);
  assert.equal(signedIn.role, 'software_support');
  assert.throws(() => service.requireSession(31), /ابتدا رمز عبور اختصاصی/);
  await service.changeOwnPassword(31, {
    currentPassword: 'SupportTestPassword!2026',
    newPassword: 'RotatedSupportPassword!2026',
    confirmPassword: 'RotatedSupportPassword!2026',
  });
  assert.equal(service.getSessionUser(31).mustChangePassword, false);
  const manager = await service.setupFirstManager({
    username: 'clinic.owner', fullName: 'Clinic Owner', password: 'FreshManagerPassword!2026',
  }, 31);
  assert.equal(manager.role, 'manager');
  assert.deepEqual(store.users().map(user => user.role), ['manager']);
  assert.equal(store.users()[0].username, 'clinic.owner');
  assert.equal(service.requireManager(31).userId, manager.id);
});

test('bootstrap account is never added when an existing clinic dataset is present', () => {
  const values = new Map([['patients', '[]']]);
  const store = { getItem(key) { return values.has(key) ? values.get(key) : null; }, setItem(key, value) { values.set(key, value); } };
  const service = new ClinicAuthService({ store });
  assert.equal(service.ensureBootstrapAccount(), false);
  assert.equal(store.getItem('users'), null);
});

test('initial manager setup is one-time and creates a renderer-scoped manager session', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  const manager = await service.setupFirstManager({
    username: 'admin',
    fullName: 'Clinic Manager',
    password: 'StrongClinicPass!2026',
  }, 10);

  assert.equal(manager.role, 'manager');
  assert.equal(Object.hasOwn(manager, 'passwordHash'), false);
  assert.equal(service.getStatus().hasUsers, true);
  assert.equal(service.requireManager(10).userId, manager.id);
  assert.equal(await verifyPassword('StrongClinicPass!2026', store.users()[0].passwordHash), true);
  await assert.rejects(() => service.setupFirstManager({
    username: 'admin2',
    fullName: 'Second Manager',
    password: 'AnotherStrongPass!2026',
  }, 11), /already configured/);
});

test('fresh installation starts with no prepared accounts and creates exactly one clinic manager', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });

  assert.deepEqual(service.readUsers(), []);
  assert.equal(service.getStatus().hasUsers, false);

  const manager = await service.setupFirstManager({
    username: 'clinic.owner',
    fullName: 'Clinic Owner',
    password: 'FreshInstallPass!2026',
  }, 21);

  const accounts = store.users();
  assert.equal(accounts.length, 1);
  assert.deepEqual(accounts.map(({ username, role, isActive }) => ({ username, role, isActive })), [
    { username: 'clinic.owner', role: 'manager', isActive: true },
  ]);
  assert.equal(manager.id, accounts[0].id);
});

test('first-run setup never replaces or silently removes an account already present in migrated data', async () => {
  const legacyAccount = {
    id: 'legacy-user-1',
    username: 'legacy.staff',
    fullName: 'Legacy Staff',
    role: 'assistant',
    roleTitle: 'دستیار',
    permissions: [],
    isActive: false,
    passwordHash: 'legacy-hash',
  };
  const store = fakeStore([legacyAccount]);
  const service = new ClinicAuthService({ store });

  await assert.rejects(() => service.setupFirstManager({
    username: 'new.owner',
    fullName: 'New Owner',
    password: 'FreshInstallPass!2026',
  }, 22), /already configured/);
  assert.deepEqual(store.users(), [legacyAccount]);
  assert.equal(service.getStatus().hasUsers, true);
});

test('login grants a session only after active-user password verification', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'admin',
    fullName: 'Clinic Manager',
    password: 'StrongClinicPass!2026',
  }, 10);
  service.logout(10);

  assert.equal(await service.login({ username: 'admin', password: 'wrong' }, 11), null);
  assert.throws(() => service.requireSession(11), /ورود معتبر/);
  const manager = await service.login({ username: 'ADMIN', password: 'StrongClinicPass!2026' }, 11);
  assert.equal(manager.username, 'admin');
  assert.equal(Object.hasOwn(manager, 'passwordHash'), false);
  assert.equal(service.requireManager(11).role, 'manager');
});

test('sessions are renderer-scoped and logout revokes access', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'admin',
    fullName: 'Clinic Manager',
    password: 'StrongClinicPass!2026',
  }, 10);

  assert.throws(() => service.requireSession(12), /ورود معتبر/);
  service.logout(10);
  assert.throws(() => service.requireSession(10), /ورود معتبر/);
});

test('inactive users cannot authenticate and active-session revocation is immediate', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'admin',
    fullName: 'Clinic Manager',
    password: 'StrongClinicPass!2026',
  }, 10);
  const users = store.users();
  users[0].isActive = false;
  store.setItem('users', JSON.stringify(users));
  assert.throws(() => service.requireSession(10), /غیرفعال شده/);
  assert.equal(await service.login({ username: 'admin', password: 'StrongClinicPass!2026' }, 11), null);
});

test('password change requires the current password and updates the stored hash', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({
    username: 'admin',
    fullName: 'Clinic Manager',
    password: 'StrongClinicPass!2026',
  }, 10);
  const updated = await service.changeOwnPassword(10, {
    currentPassword: 'StrongClinicPass!2026',
    newPassword: 'ReplacementPassword!2026',
    confirmPassword: 'ReplacementPassword!2026',
  });
  assert.equal(updated.mustChangePassword, false);
  assert.equal(await verifyPassword('ReplacementPassword!2026', store.users()[0].passwordHash), true);
  await assert.rejects(() => service.changeOwnPassword(10, {
    currentPassword: 'StrongClinicPass!2026',
    newPassword: 'ThirdPassword!2026',
    confirmPassword: 'ThirdPassword!2026',
  }), /رمز عبور فعلی صحیح نیست/);
});

test('manager-only user creation hashes passwords in the main process and never returns hashes', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({ username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  const created = await service.createUser(10, {
    username: 'secretary', fullName: 'Clinic Secretary', role: 'receptionist', roleTitle: 'منشی',
    permissions: ['view_patients', 'create_appointments'], password: 'SecretaryPass!2026',
  });
  assert.equal(created.username, 'secretary');
  assert.equal(Object.hasOwn(created, 'passwordHash'), false);
  assert.equal(await verifyPassword('SecretaryPass!2026', store.users()[1].passwordHash), true);
  await assert.rejects(() => service.createUser(11, {
    username: 'intruder', fullName: 'Intruder', role: 'assistant', roleTitle: 'دستیار',
    permissions: [], password: 'IntruderPass!2026',
  }), /ورود معتبر/);
  await assert.rejects(() => service.createUser(10, {
    username: 'manager2', fullName: 'Second Manager', role: 'manager', roleTitle: 'مدیر',
    permissions: [], password: 'ManagerPass!2026',
  }), /اطلاعات حساب/);
});

test('manager password reset revokes target sessions and requires a new login', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({ username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  const target = await service.createUser(10, {
    username: 'doctor1', fullName: 'Clinic Doctor', role: 'doctor', roleTitle: 'پزشک',
    permissions: ['view_patients'], password: 'DoctorPass!2026',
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
  await service.setupFirstManager({ username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);
  const user = await service.createUser(10, {
    username: 'newdoctor', fullName: 'New Doctor', role: 'doctor', roleTitle: 'پزشک',
    permissions: ['view_patients'], password: 'TemporaryPass!2026',
  });
  await service.login({ username: 'newdoctor', password: 'TemporaryPass!2026' }, 11);
  assert.equal(service.getSessionUser(11).mustChangePassword, true);
  assert.throws(() => service.requireSession(11), /ابتدا رمز عبور اختصاصی/);
  await service.changeOwnPassword(11, {
    currentPassword: 'TemporaryPass!2026',
    newPassword: 'PersonalPassword!2026',
    confirmPassword: 'PersonalPassword!2026',
  });
  assert.equal(service.getSessionUser(11).mustChangePassword, false);
  assert.equal(service.requireSession(11).userId, user.id);
});

test('failed re-authentication revokes an existing session and throttles repeated guesses', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  await service.setupFirstManager({ username: 'admin', fullName: 'Clinic Manager', password: 'StrongClinicPass!2026' }, 10);

  assert.equal(await service.login({ username: 'admin', password: 'wrong-password' }, 10), null);
  assert.throws(() => service.requireSession(10), /ورود معتبر/);

  for (let index = 0; index < 4; index += 1) {
    assert.equal(await service.login({ username: 'admin', password: 'wrong-password' }, 11), null);
  }
  // The fifth failure starts a short cooldown; even a correct password is rejected during it.
  assert.equal(await service.login({ username: 'admin', password: 'wrong-password' }, 11), null);
  assert.equal(await service.login({ username: 'admin', password: 'StrongClinicPass!2026' }, 11), null);
  assert.throws(() => service.requireSession(11), /ورود معتبر/);
});

test('application restart discards renderer sessions but preserves the manager account', async () => {
  const store = fakeStore();
  const firstProcess = new ClinicAuthService({ store });

  const manager = await firstProcess.setupFirstManager({
    username: 'clinic.owner',
    fullName: 'Clinic Owner',
    password: 'RestartSafePass!2026',
  }, 41);
  assert.equal(firstProcess.requireManager(41).userId, manager.id);

  // A new service instance models a fresh Electron main-process startup using
  // the same durable storage adapter and a new renderer identifier.
  const restartedProcess = new ClinicAuthService({ store });
  assert.throws(() => restartedProcess.requireSession(41), /ورود معتبر/);
  assert.equal(restartedProcess.getStatus().hasUsers, true);
  assert.deepEqual(restartedProcess.readUsers().map(user => user.username), ['clinic.owner']);

  await assert.rejects(() => restartedProcess.setupFirstManager({
    username: 'replacement.owner',
    fullName: 'Replacement Owner',
    password: 'AnotherRestartPass!2026',
  }, 43), /already configured/);
  assert.deepEqual(restartedProcess.readUsers().map(user => user.id), [manager.id]);

  const signedIn = await restartedProcess.login({
    username: 'CLINIC.OWNER',
    password: 'RestartSafePass!2026',
  }, 42);
  assert.equal(signedIn.id, manager.id);
  assert.equal(restartedProcess.requireManager(42).userId, manager.id);
});

test('concurrent first-run setup attempts cannot create multiple manager accounts', async () => {
  const store = fakeStore();
  const service = new ClinicAuthService({ store });
  const attempts = await Promise.allSettled([
    service.setupFirstManager({
      username: 'first.owner',
      fullName: 'First Owner',
      password: 'FirstOwnerPass!2026',
    }, 51),
    service.setupFirstManager({
      username: 'second.owner',
      fullName: 'Second Owner',
      password: 'SecondOwnerPass!2026',
    }, 52),
  ]);

  assert.equal(attempts.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(attempts.filter(result => result.status === 'rejected').length, 1);
  assert.equal(store.users().length, 1);
  assert.equal(store.users()[0].role, 'manager');
  assert.equal(service.getStatus().hasUsers, true);
});

