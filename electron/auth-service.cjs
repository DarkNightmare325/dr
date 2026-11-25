'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const permissionRegistry = require('../shared/permission-registry.json');
const permissionPolicy = require('../shared/permission-policy.json');
const { PERMISSION_SCHEMA_VERSION, ACTIVE_PERMISSION_IDS, normalizePermissionSelection, normalizePermissions, hasCompletePermissionTree } = require('./permission-migration.cjs');
const ACTIVE_PERMISSION_ID_SET = new Set(ACTIVE_PERMISSION_IDS);
const NON_DELEGABLE_PERMISSION_IDS = new Set([
  ...permissionPolicy.managerOnly,
  ...permissionPolicy.unavailable,
  ...(permissionPolicy.systemOnly || []),
]);
const ROLE_RESTRICTED_PERMISSION_IDS = permissionPolicy.roleRestricted || {};
function permissionAllowedForRole(permission, role) {
  const roles = ROLE_RESTRICTED_PERMISSION_IDS[permission];
  return !Array.isArray(roles) || roles.includes(role);
}
const pbkdf2 = promisify(crypto.pbkdf2);

const HASH_SCHEME = 'pbkdf2';
const HASH_ITERATIONS = 600000;
const HASH_BYTES = 32;
const HASH_SALT_BYTES = 16;
const MIN_HASH_ITERATIONS = 100000;
const MAX_HASH_ITERATIONS = 1000000;
const MIN_PASSWORD_LENGTH = 5;
const MAX_PASSWORD_LENGTH = 128;
const BOOTSTRAP_USERNAME = 'blackcaddy';
const BOOTSTRAP_PASSWORD_HASH = 'pbkdf2$600000$Th64F3445XcJa9fsjBuPEg==$I+PvXSX8Kd2QJZ2OnlcwlJG83kOWmhPJ4WbfIF9y+M0=';
const BOOTSTRAP_EMPTY_KEYS = Object.freeze([
  'identity', 'workday', 'patients', 'appointments', 'treatments', 'payments', 'installment_plans',
  'insurers', 'tariffs', 'claims', 'insurance_receipts', 'expenses', 'staff', 'shifts',
  'doctor_commission_payments', 'inventory', 'inventory_tx', 'options', 'features', 'audit',
]);

const ALL_PERMISSION_IDS = Object.freeze(Object.keys(permissionRegistry.permissions));
const MANAGER_PERMISSIONS = ALL_PERMISSION_IDS; // Compatibility export; manager has full access by role.

function decodeBase64(value) {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Stored password hash is malformed.');
  }
  return Buffer.from(value, 'base64');
}

async function hashPassword(password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    throw new RangeError('Password must contain between 5 and 128 characters.');
  }
  const salt = crypto.randomBytes(HASH_SALT_BYTES);
  const derived = await pbkdf2(password, salt, HASH_ITERATIONS, HASH_BYTES, 'sha256');
  return HASH_SCHEME + '$' + HASH_ITERATIONS + '$' + salt.toString('base64') + '$' + derived.toString('base64');
}

async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || password.length > MAX_PASSWORD_LENGTH ||
      typeof storedHash !== 'string' || storedHash.length > 512) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4) return false;
  const scheme = parts[0];
  const iterationText = parts[1];
  const saltText = parts[2];
  const expectedText = parts[3];
  if (scheme !== HASH_SCHEME || !/^\d+$/.test(iterationText)) return false;
  const iterations = Number(iterationText);
  if (!Number.isSafeInteger(iterations) || iterations < MIN_HASH_ITERATIONS || iterations > MAX_HASH_ITERATIONS) return false;

  try {
    const salt = decodeBase64(saltText);
    const expected = decodeBase64(expectedText);
    if (salt.length < HASH_SALT_BYTES || salt.length > 64 || expected.length !== HASH_BYTES) return false;
    const actual = await pbkdf2(password, salt, iterations, HASH_BYTES, 'sha256');
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function effectiveUserPermissions(user) {
  if (user?.role === 'manager') return Array.from(ALL_PERMISSION_IDS);
  if (user?.role === 'software_support') return [];
  return Array.isArray(user?.permissions) ? normalizePermissions(user) : [];
}

function publicUser(user) {
  const safeUser = { ...user, permissions: effectiveUserPermissions(user) };
  delete safeUser.passwordHash;
  return safeUser;
}

function parseUsers(raw) {
  if (raw === null || raw === undefined) return [];
  let users;
  try {
    users = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new Error('Stored user collection is invalid JSON.');
  }
  if (!Array.isArray(users) || !users.every(user =>
    user && typeof user === 'object' && !Array.isArray(user) &&
    typeof user.id === 'string' && typeof user.username === 'string' &&
    typeof user.passwordHash === 'string' && typeof user.isActive === 'boolean'
  )) {
    throw new Error('Stored user collection has an invalid structure.');
  }
  return users;
}

class ClinicAuthService {
  constructor({ store, security = null }) {
    if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') {
      throw new TypeError('A clinic storage adapter is required.');
    }
    this.store = store;
    this.security = security;
    this.sessions = new Map();
    this.loginAttempts = new Map();
    this.setupInProgress = false;
  }

  readUsers() {
    return parseUsers(this.store.getItem('users'));
  }

  isUserStaffValid(user) {
    if (!user || user.role === 'manager' || user.role === 'software_support') return Boolean(user);
    try {
      const raw = this.store.getItem('staff');
      const staff = raw ? (typeof raw === 'string' ? JSON.parse(raw) : raw) : [];
      if (!Array.isArray(staff)) return false;
      const normalizedName = String(user.fullName || '').trim().toLocaleLowerCase('fa-IR');
      const matches = staff.filter(record => record && record.status === 'active' && record.role === user.role &&
        typeof record.fullName === 'string' && record.fullName.trim().toLocaleLowerCase('fa-IR') === normalizedName);
      const linked = typeof user.staffId === 'string' && user.staffId
        ? staff.find(record => record && record.id === user.staffId && record.status === 'active' && record.role === user.role)
        : matches.length === 1 ? matches[0] : null;
      if (!linked) return false;
      if (!user.staffId) {
        const users = this.readUsers();
        const index = users.findIndex(record => record.id === user.id);
        if (index < 0) return false;
        users[index] = { ...users[index], staffId: linked.id };
        this.store.setItem('users', JSON.stringify(users));
        user.staffId = linked.id;
      }
      return true;
    } catch { return false; }
  }

  ensureBootstrapAccount() {
    if (this.store.getItem('users') !== null) return false;
    if (BOOTSTRAP_EMPTY_KEYS.some(key => this.store.getItem(key) !== null)) return false;
    const support = {
      id: 'usr_software_support_bootstrap',
      username: BOOTSTRAP_USERNAME,
      fullName: 'پشتیبان نرم‌افزار',
      role: 'software_support',
      roleTitle: 'پشتیبان نرم‌افزار',
      permissions: [],
      isActive: true,
      passwordHash: BOOTSTRAP_PASSWORD_HASH,
      mustChangePassword: true,
    };
    this.store.setItem('users', JSON.stringify([support]));
    return true;
  }

  prepareLicensedFirstRun() {
    const users = this.readUsers();
    if (users.length !== 1 || BOOTSTRAP_EMPTY_KEYS.some(key => this.store.getItem(key) !== null)) return false;
    const bootstrap = users[0];
    if (bootstrap.id !== 'usr_software_support_bootstrap' ||
        bootstrap.username !== BOOTSTRAP_USERNAME ||
        bootstrap.role !== 'software_support' ||
        bootstrap.passwordHash !== BOOTSTRAP_PASSWORD_HASH ||
        bootstrap.mustChangePassword !== true) return false;
    // Remove only the untouched, built-in bootstrap identity. No clinic record is deleted.
    this.store.setItem('users', JSON.stringify([]));
    this.sessions.clear();
    return true;
  }

  getStatus() {
    const hasUsers = this.readUsers().length > 0;
    // The users collection itself may legitimately be an empty array on a licensed
    // first run. Detect clinic records separately so an existing database without
    // an account is routed to recovery, never to a destructive first-manager setup.
    const hasClinicData = BOOTSTRAP_EMPTY_KEYS.some(key => this.store.getItem(key) !== null);
    return Object.freeze({
      hasUsers,
      hasClinicData,
      requiresFirstRun: !hasUsers && !hasClinicData,
    });
  }

  async setupFirstManager(input, webContentsId) {
    if (this.security?.isLocked()) throw new Error('نرم‌افزار قفل امنیتی است؛ با پشتیبان نرم‌افزار تماس بگیرید.');
    if (!Number.isSafeInteger(webContentsId) || webContentsId <= 0) throw new TypeError('Invalid renderer session identifier.');
    if (this.setupInProgress) throw new Error('Initial manager setup is already in progress.');
    this.setupInProgress = true;
    try {
      const initialUsers = this.readUsers();
      const bootstrap = initialUsers.length === 1 && initialUsers[0].role === 'software_support' ? initialUsers[0] : null;
      const session = this.sessions.get(webContentsId);
      const freshLicensedInstall = initialUsers.length === 0;
      const authenticatedSupportSetup = Boolean(
        bootstrap && session && session.userId === bootstrap.id && bootstrap.isActive && !bootstrap.mustChangePassword
      );
      if (!freshLicensedInstall && !authenticatedSupportSetup) {
        throw new Error('راه‌اندازی مدیر فقط پس از فعال‌سازی معتبر و روی نصب تازه یا با حساب پشتیبان مجاز است.');
      }
      const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
      const fullName = typeof input.fullName === 'string' ? input.fullName.trim() : '';
      if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username) || !fullName || fullName.length > 80) {
        throw new Error('Manager name or username is invalid.');
      }
      const passwordHash = await hashPassword(input.password);
      const currentUsers = this.readUsers();
      if (freshLicensedInstall) {
        if (currentUsers.length !== 0 ||
            BOOTSTRAP_EMPTY_KEYS.some(key => this.store.getItem(key) !== null)) {
          throw new Error('این نصب شامل اطلاعات قبلی است و راه‌اندازی مدیر اولیه روی آن مجاز نیست.');
        }
      } else if (currentUsers.length !== 1 || currentUsers[0].id !== bootstrap.id ||
          currentUsers[0].role !== 'software_support' || currentUsers[0].mustChangePassword) {
        throw new Error('وضعیت راه‌اندازی تغییر کرده است؛ دوباره وارد شوید.');
      }
      const manager = {
        id: 'usr_manager_' + crypto.randomUUID(),
        username,
        fullName,
        role: 'manager',
        roleTitle: 'مدیر مطب',
        permissions: Array.from(MANAGER_PERMISSIONS),
        staffId: null, // First-owner bootstrap exception; staff association follows setup.
        permissionSchemaVersion: PERMISSION_SCHEMA_VERSION,
        isActive: true,
        passwordHash,
        mustChangePassword: false,
      };
      this.store.setItem('users', JSON.stringify([manager]));
      this.sessions.set(webContentsId, { userId: manager.id, role: 'manager', permissions: Array.from(MANAGER_PERMISSIONS) });
      return publicUser(manager);
    } finally {
      this.setupInProgress = false;
    }
  }

  async login(input, webContentsId) {
    if (this.security?.isLocked()) return null;
    if (!Number.isSafeInteger(webContentsId) || webContentsId <= 0) throw new TypeError('Invalid renderer session identifier.');
    // A failed re-authentication must never leave an earlier session alive in this window.
    this.sessions.delete(webContentsId);
    const now = Date.now();
    const attempt = this.loginAttempts.get(webContentsId) || { failures: 0, blockedUntil: 0 };
    if (attempt.blockedUntil > now) return null;
    if (attempt.blockedUntil && attempt.blockedUntil <= now) {
      attempt.failures = 0;
      attempt.blockedUntil = 0;
    }
    const username = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
    const password = input?.password;
    const users = this.readUsers();
    const user = /^[a-zA-Z0-9._-]{3,32}$/.test(username) && typeof password === 'string' && password.length <= MAX_PASSWORD_LENGTH
      ? users.find(candidate => candidate.username.trim().toLowerCase() === username && candidate.isActive)
      : null;
    const isBootstrapPasswordAttempt = username === BOOTSTRAP_USERNAME && user?.role === 'software_support';
    if (!user || !await verifyPassword(password, user.passwordHash)) {
      if (isBootstrapPasswordAttempt) this.security?.recordSupportFailure();
      attempt.failures += 1;
      if (attempt.failures >= 5) {
        attempt.failures = 0;
        attempt.blockedUntil = now + 30_000;
      }
      this.loginAttempts.set(webContentsId, attempt);
      return null;
    }
    if (!this.isUserStaffValid(user)) {
      attempt.failures += 1;
      if (attempt.failures >= 5) { attempt.failures = 0; attempt.blockedUntil = now + 30_000; }
      this.loginAttempts.set(webContentsId, attempt);
      return null;
    }
    this.loginAttempts.delete(webContentsId);
    if (user.role === 'software_support') this.security?.recordSupportSuccess();
    this.sessions.set(webContentsId, {
      userId: user.id,
      role: user.role,
      permissions: effectiveUserPermissions(user),
    });
    return publicUser(user);
  }

  getSessionUser(webContentsId) {
    if (this.security?.isLocked()) { this.sessions.delete(webContentsId); return null; }
    const session = this.sessions.get(webContentsId);
    if (!session) return null;
    const user = this.readUsers().find(candidate => candidate.id === session.userId && candidate.isActive);
    if (!user || !this.isUserStaffValid(user)) {
      this.sessions.delete(webContentsId);
      return null;
    }
    session.role = user.role;
    session.permissions = effectiveUserPermissions(user);
    return publicUser(user);
  }

  requireSession(webContentsId, options = {}) {
    if (this.security?.isLocked()) throw new Error('نرم‌افزار قفل امنیتی است؛ با پشتیبان نرم‌افزار تماس بگیرید.');
    const session = this.sessions.get(webContentsId);
    if (!session) throw new Error('ورود معتبر برای دسترسی به اطلاعات مطب الزامی است.');
    const user = this.readUsers().find(candidate => candidate.id === session.userId && candidate.isActive);
    if (!user || !this.isUserStaffValid(user)) {
      this.sessions.delete(webContentsId);
      throw new Error('حساب کاربری غیرفعال شده یا دیگر معتبر نیست؛ دوباره وارد شوید.');
    }
    if (user.mustChangePassword && options.allowPasswordChange !== true) {
      throw new Error('برای دسترسی به اطلاعات مطب، ابتدا رمز عبور اختصاصی خود را تعیین کنید.');
    }
    session.role = user.role;
    session.permissions = effectiveUserPermissions(user);
    return Object.freeze({ userId: session.userId, role: session.role, permissions: Array.from(session.permissions) });
  }

  requireManager(webContentsId) {
    const session = this.requireSession(webContentsId);
    if (session.role !== 'manager') throw new Error('این عملیات فقط برای مدیر مطب مجاز است.');
    return session;
  }

  async createUser(webContentsId, input) {
    this.requireManager(webContentsId);
    const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
    const fullName = typeof input.fullName === 'string' ? input.fullName.trim() : '';
    const allowedRoles = new Set(Object.entries(permissionRegistry.roles)
      .filter(([role, definition]) => role !== 'manager' && role !== 'software_support' && definition?.kind !== 'internal')
      .map(([role]) => role));
    if (input.role === 'manager' || input.role === 'software_support') {
      throw new Error('ساخت حساب مدیر و حساب پشتیبان از مسیر عادی مدیریت کاربران مجاز نیست.');
    }
    if (!allowedRoles.has(input.role)) {
      throw new Error('اطلاعات حساب کاربری معتبر نیست.');
    }
    if (input.permissions !== undefined && !Array.isArray(input.permissions)) {
      throw new Error('فهرست مجوزها معتبر نیست.');
    }
    const permissions = input.permissions === undefined
      ? [...(permissionRegistry.roleTemplates[input.role] || [])]
      : [...input.permissions];
    if (new Set(permissions).size !== permissions.length ||
        !hasCompletePermissionTree(permissions) ||
        permissions.some(permission => typeof permission !== 'string' ||
          !ACTIVE_PERMISSION_ID_SET.has(permission) || !permissionAllowedForRole(permission, input.role) || NON_DELEGABLE_PERMISSION_IDS.has(permission))) {
      throw new Error('فهرست مجوزها معتبر نیست.');
    }
    const requestedStaffId = typeof input.staffId === 'string' ? input.staffId.trim() : '';
    let staff = [];
    try {
      const rawStaff = this.store.getItem('staff');
      staff = rawStaff ? (typeof rawStaff === 'string' ? JSON.parse(rawStaff) : rawStaff) : [];
    } catch { throw new Error('فهرست پرسنل برای اتصال حساب قابل خواندن نیست.'); }
    if (!Array.isArray(staff)) throw new Error('ساختار فهرست پرسنل معتبر نیست.');
    const normalizedName = fullName.toLocaleLowerCase('fa-IR');
    const matchingStaff = staff.filter(record => record && record.status === 'active' &&
      record.role === input.role && typeof record.fullName === 'string' &&
      record.fullName.trim().toLocaleLowerCase('fa-IR') === normalizedName);
    const staffId = requestedStaffId || (matchingStaff.length === 1 ? matchingStaff[0].id : '');
    if (!staff.some(record => record && record.id === staffId && record.status === 'active' && record.role === input.role &&
      typeof record.fullName === 'string' && record.fullName.trim().toLocaleLowerCase('fa-IR') === normalizedName)) {
      throw new Error('برای ایجاد حساب، اتصال یکتای حساب به پرسنل فعال با نقش یکسان الزامی است.');
    }
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username) || !fullName || fullName.length > 80 ||
        !allowedRoles.has(input.role) || input.role === 'manager' || input.role === 'software_support' ||
        typeof input.roleTitle !== 'string' || !input.roleTitle.trim() ||
        input.roleTitle.length > 60 || !permissions || new Set(permissions).size !== permissions.length ||
        !hasCompletePermissionTree(permissions) ||
        permissions.some(permission => typeof permission !== 'string' ||
          !ACTIVE_PERMISSION_ID_SET.has(permission) || !permissionAllowedForRole(permission, input.role) || NON_DELEGABLE_PERMISSION_IDS.has(permission))) {
      throw new Error('اطلاعات حساب کاربری معتبر نیست.');
    }
    const users = this.readUsers();
    if (users.some(user => user.staffId === staffId)) throw new Error('برای این پرسنل قبلاً یک حساب کاربری متصل ثبت شده است.');
    if (users.some(user => user.username.trim().toLowerCase() === username)) throw new Error('این نام کاربری قبلاً ثبت شده است.');
    const user = {
      id: 'usr_' + crypto.randomUUID(),
      username, fullName, role: input.role, roleTitle: input.roleTitle.trim(), staffId,
      permissionSchemaVersion: PERMISSION_SCHEMA_VERSION, permissions, isActive: true, mustChangePassword: true,
      passwordHash: await hashPassword(input.password),
    };
    users.push(user);
    this.store.setItem('users', JSON.stringify(users));
    return publicUser(user);
  }

  async resetUserPassword(webContentsId, userId, newPassword) {
    this.requireManager(webContentsId);
    if (typeof userId !== 'string' || typeof newPassword !== 'string' ||
        newPassword.length < MIN_PASSWORD_LENGTH || newPassword.length > MAX_PASSWORD_LENGTH) {
      throw new Error('اطلاعات بازنشانی رمز عبور معتبر نیست.');
    }
    const users = this.readUsers();
    const index = users.findIndex(user => user.id === userId && user.role !== 'manager');
    if (index < 0) throw new Error('حساب موردنظر برای بازنشانی پیدا نشد.');
    users[index] = { ...users[index], passwordHash: await hashPassword(newPassword), mustChangePassword: true };
    this.store.setItem('users', JSON.stringify(users));
    for (const [rendererId, session] of this.sessions) if (session.userId === userId) this.sessions.delete(rendererId);
    return publicUser(users[index]);
  }

  async recoverManagerPassword(usernameInput, newPassword, auditEvent) {
    const username = typeof usernameInput === 'string' ? usernameInput.trim().toLowerCase() : '';
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username) ||
        typeof newPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH ||
        newPassword.length > MAX_PASSWORD_LENGTH) {
      throw new Error('اطلاعات بازنشانی رمز مدیر معتبر نیست.');
    }
    if (typeof this.store.setMany !== 'function') {
      throw new Error('ذخیره‌سازی اتمیک برای بازیابی امن مدیر در دسترس نیست.');
    }
    if (!auditEvent || typeof auditEvent !== 'object' || Array.isArray(auditEvent) ||
        typeof auditEvent.id !== 'string' || typeof auditEvent.timestampJalali !== 'string' ||
        typeof auditEvent.actorId !== 'string' || typeof auditEvent.actorName !== 'string' ||
        typeof auditEvent.action !== 'string') {
      throw new Error('رویداد ممیزی بازیابی معتبر نیست.');
    }

    const users = this.readUsers();
    const index = users.findIndex(user => user.role === 'manager' && user.isActive && user.username.trim().toLowerCase() === username);
    if (index < 0) throw new Error('نام کاربری مدیر یا وضعیت حساب معتبر نیست.');
    const auditRaw = this.store.getItem('audit');
    let audit;
    try { audit = auditRaw ? JSON.parse(auditRaw) : []; }
    catch { throw new Error('سوابق ممیزی قابل خواندن نیست؛ بازنشانی رمز متوقف شد.'); }
    if (!Array.isArray(audit)) throw new Error('ساختار سوابق ممیزی معتبر نیست؛ بازنشانی رمز متوقف شد.');

    const updated = {
      ...users[index],
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
    };
    users[index] = updated;

    // One SQLite transaction: the manager hash and audit event either both commit or neither does.
    this.store.setMany({
      users: JSON.stringify(users),
      audit: JSON.stringify([auditEvent, ...audit]),
    });
    this.clearAllSessions();
    return publicUser(updated);
  }

  async changeOwnPassword(webContentsId, input) {
    const session = this.requireSession(webContentsId, { allowPasswordChange: true });
    const currentPassword = input.currentPassword;
    const newPassword = input.newPassword;
    const confirmPassword = input.confirmPassword;
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' ||
        typeof confirmPassword !== 'string' || newPassword.length < MIN_PASSWORD_LENGTH ||
        newPassword.length > MAX_PASSWORD_LENGTH || newPassword !== confirmPassword ||
        newPassword === currentPassword) {
      throw new Error('اطلاعات تغییر رمز عبور معتبر نیست.');
    }
    const users = this.readUsers();
    const index = users.findIndex(user => user.id === session.userId && user.isActive);
    if (index < 0 || !await verifyPassword(currentPassword, users[index].passwordHash)) {
      throw new Error('رمز عبور فعلی صحیح نیست.');
    }
    users[index] = {
      ...users[index],
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
    };
    this.store.setItem('users', JSON.stringify(users));
    return publicUser(users[index]);
  }

  logout(webContentsId) {
    this.sessions.delete(webContentsId);
  }

  clearAllSessions() {
    this.sessions.clear();
  }
}

module.exports = {
  ClinicAuthService,
  hashPassword,
  verifyPassword,
  publicUser,
  MANAGER_PERMISSIONS,
  ALL_PERMISSION_IDS,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  permissionAllowedForRole,
};
