'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ClinicAuthService, hashPassword, verifyPassword } = require('./auth-service.cjs');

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
