'use strict';

const permissionPolicy = require('../shared/permission-policy.json');
const permissionRegistry = require('../shared/permission-registry.json');
const FIXED_PERMISSION_ROLES = new Set(permissionPolicy.fixedPermissionRoles || []);
function samePermissionSet(left, right) { return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every(permission => right.includes(permission)); }
const { ACTIVE_PERMISSION_IDS, hasCompletePermissionTree } = require('./permission-migration.cjs');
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

function parseUsers(raw) {
  let users;
  try { users = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw; }
  catch { throw new Error('فهرست حساب‌های کاربری ذخیره‌شده معتبر نیست.'); }
  if (!Array.isArray(users) || !users.every(user => user && typeof user === 'object' &&
      !Array.isArray(user) && typeof user.id === 'string' && typeof user.passwordHash === 'string')) {
    throw new Error('فهرست حساب‌های کاربری ذخیره‌شده معتبر نیست.');
  }
  return users;
}

function mergeSafeUserUpdates(existingRaw, incoming, session, allowedPermissions) {
  if (!session || session.role !== 'manager') throw new Error('ویرایش حساب‌ها فقط برای مدیر مطب مجاز است.');
  if (!Array.isArray(incoming)) throw new Error('فهرست حساب‌های کاربری معتبر نیست.');
  if (!Array.isArray(allowedPermissions) || allowedPermissions.some(value => typeof value !== 'string')) {
    throw new TypeError('A trusted permission allowlist is required.');
  }
  const existing = parseUsers(existingRaw);
  const existingById = new Map(existing.map(user => [user.id, user]));
  if (existingById.size !== existing.length) throw new Error('شناسه حساب‌های ذخیره‌شده تکراری است.');
  if (incoming.length !== existing.length) throw new Error('ایجاد یا حذف حساب فقط از مسیر امن مدیریت حساب مجاز است.');
  const seen = new Set();
  const merged = incoming.map(candidate => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) ||
        typeof candidate.id !== 'string' || !existingById.has(candidate.id) || seen.has(candidate.id)) {
      throw new Error('ایجاد یا حذف حساب فقط از مسیر امن مدیریت حساب مجاز است.');
    }
    seen.add(candidate.id);
    const current = existingById.get(candidate.id);
    for (const field of ['username', 'fullName', 'role', 'roleTitle']) {
      if (candidate[field] !== current[field]) throw new Error('تغییر هویت یا نقش حساب فقط از مسیر امن مجاز است.');
    }
    if (candidate.mustChangePassword !== (current.mustChangePassword ?? false)) {
      throw new Error('تغییر وضعیت امنیتی حساب فقط از مسیر امن مجاز است.');
    }
    if (typeof candidate.isActive !== 'boolean') throw new Error('وضعیت حساب کاربری معتبر نیست.');
    if (FIXED_PERMISSION_ROLES.has(current.role) &&
        !samePermissionSet(candidate.permissions, permissionRegistry.roleTemplates[current.role])) {
      throw new Error('مجوزهای نقش منشی ثابت است و قابل تغییر نیست.');
    }
    if (!Array.isArray(candidate.permissions) ||
        new Set(candidate.permissions).size !== candidate.permissions.length) {
      throw new Error('فهرست مجوزهای حساب کاربری معتبر نیست.');
    }
    if (current.role === 'software_support') throw new Error('حساب پشتیبان از مسیر مدیریت کاربران قابل تغییر نیست.');
    const currentPermissions = Array.isArray(current.permissions) ? current.permissions : [];
    // The manager keeps the immutable full owner grant set. Ordinary accounts
    // may receive only IDs in the currently implemented permission tree.
    if (current.role === 'manager') {
      if (JSON.stringify(candidate.permissions) !== JSON.stringify(currentPermissions)) {
        throw new Error('مجوزهای حساب مدیر از این مسیر قابل تغییر نیست.');
      }
    } else if (FIXED_PERMISSION_ROLES.has(current.role)) {
      if (!samePermissionSet(candidate.permissions, permissionRegistry.roleTemplates[current.role])) {
        throw new Error('مجوزهای نقش منشی ثابت است و قابل تغییر نیست.');
      }
    } else {
      // Historical employee identities remain as inactive audit references only.
      // No other employee role may hold an active login or delegated grants.
      if (candidate.isActive || candidate.permissions.length !== 0) {
        throw new Error('در این نسخه فقط حساب مدیر و یک حساب منشی می‌توانند فعال باشند.');
      }
    }
    if (candidate.id === session.userId && candidate.isActive !== current.isActive) {
      throw new Error('مدیر نمی‌تواند حساب فعال خودش را غیرفعال کند.');
    }
    return {
      ...current,
      isActive: candidate.isActive,
      permissions: current.role === 'manager' ? currentPermissions : [...candidate.permissions],
    };
  });
  const activeManagers = merged.filter(user => user.role === 'manager' && user.isActive === true);
  const activeReceptionists = merged.filter(user => user.role === 'receptionist' && user.isActive === true);
  if (activeManagers.length !== 1) throw new Error('باید دقیقاً یک حساب مدیر فعال باقی بماند.');
  if (activeReceptionists.length > 1) throw new Error('فقط یک حساب منشی می‌تواند فعال باشد.');
  return JSON.stringify(merged);
}

function updateOwnToothNumberDisplay(existingRaw, userId, display) {
  if (typeof userId !== 'string' || !userId.trim()) {
    throw new Error('حساب کاربری نشست معتبر نیست.');
  }
  if (display !== 'fdi' && display !== 'palmer') {
    throw new Error('شیوه نمایش شماره دندان معتبر نیست.');
  }

  const users = parseUsers(existingRaw);
  const ids = new Set(users.map(user => user.id));
  if (ids.size !== users.length) throw new Error('شناسه حساب‌های ذخیره‌شده تکراری است.');

  const user = users.find(candidate => candidate.id === userId);
  if (!user || user.isActive !== true || !['manager', 'receptionist'].includes(user.role)) {
    throw new Error('حساب فعال برای تغییر این ترجیح پیدا نشد.');
  }

  return JSON.stringify(users.map(candidate =>
    candidate.id === userId
      ? { ...candidate, toothNumberDisplay: display }
      : candidate
  ));
}

module.exports = { mergeSafeUserUpdates, updateOwnToothNumberDisplay };
