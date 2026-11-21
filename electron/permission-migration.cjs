'use strict';

const permissionRegistry = require('../shared/permission-registry.json');
const PERMISSION_SCHEMA_VERSION = permissionRegistry.permissionSchemaVersion || 17;
const ALL_PERMISSION_IDS = Object.freeze(Object.keys(permissionRegistry.permissions));

function collectPermissionIds(node) {
  if (!node || typeof node !== 'object') return [];
  return [
    ...(typeof node.permission === 'string' ? [node.permission] : []),
    ...(Array.isArray(node.children) ? node.children.flatMap(collectPermissionIds) : []),
  ];
}

const ACTIVE_PERMISSION_IDS = Object.freeze([...new Set(
  Object.values(permissionRegistry.permissionTree || {}).flatMap(collectPermissionIds)
)]);
const ACTIVE_PERMISSION_ID_SET = new Set(ACTIVE_PERMISSION_IDS);
const permissionPolicy = require('../shared/permission-policy.json');
const MANAGER_ONLY_PERMISSION_IDS = new Set(permissionPolicy.managerOnly);
const UNAVAILABLE_PERMISSION_IDS = new Set(permissionPolicy.unavailable);
const SYSTEM_ONLY_PERMISSION_IDS = new Set(permissionPolicy.systemOnly || []);
const ROLE_RESTRICTED_PERMISSION_IDS = permissionPolicy.roleRestricted || {};
function permissionAllowedForRole(permission, role) {
  const roles = ROLE_RESTRICTED_PERMISSION_IDS[permission];
  return !Array.isArray(roles) || roles.includes(role);
}

function parseUsers(raw) {
  let users;
  try {
    users = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
  } catch {
    throw new Error('فهرست حساب‌های کاربری برای مهاجرت مجوزها معتبر نیست.');
  }
  if (!Array.isArray(users) || !users.every(user =>
    user && typeof user === 'object' && !Array.isArray(user) &&
    typeof user.id === 'string' && typeof user.username === 'string' &&
    typeof user.passwordHash === 'string' && typeof user.isActive === 'boolean'
  )) {
    throw new Error('ساختار حساب‌ها برای مهاجرت مجوزها معتبر نیست؛ اطلاعات بدون تغییر حفظ شدند.');
  }
  if (new Set(users.map(user => user.id)).size !== users.length) {
    throw new Error('شناسه کاربران تکراری است؛ مهاجرت مجوزها متوقف شد.');
  }
  return users;
}

/**
 * Permission reset v17:
 * - Managers keep system ownership and are not governed by delegated grants.
 * - Software support remains isolated.
 * - Existing non-manager accounts lose all old page grants.
 * - Technical managers keep only an explicitly assigned global feature-lock grant.
 * - Accounts already on v17 can hold only grants represented in the current permission tree.
 */
function normalizePermissions(user) {
  if (user.permissions !== undefined &&
      (!Array.isArray(user.permissions) || user.permissions.some(permission => typeof permission !== 'string'))) {
    throw new Error('فهرست مجوزهای ذخیره‌شده ساختار معتبری ندارد؛ مهاجرت بدون تغییر متوقف شد.');
  }
  if (user.role === 'manager') return [...ALL_PERMISSION_IDS];
  if (user.role === 'software_support') return [];

  const source = Array.isArray(user.permissions) ? [...user.permissions] : [];
  const schemaVersion = user.permissionSchemaVersion ?? 0;
  if (schemaVersion < PERMISSION_SCHEMA_VERSION) {
    return user.role === 'tech_admin' && source.includes('manage_features')
      ? ['manage_features']
      : [];
  }
  return [...new Set(source)].filter(permission =>
    ACTIVE_PERMISSION_ID_SET.has(permission) &&
    permissionAllowedForRole(permission, user.role) &&
    !MANAGER_ONLY_PERMISSION_IDS.has(permission) &&
    !UNAVAILABLE_PERMISSION_IDS.has(permission) &&
    !SYSTEM_ONLY_PERMISSION_IDS.has(permission)
  );
}

function migratePermissionSchema(store) {
  if (!store || typeof store.getItem !== 'function' || typeof store.setItem !== 'function') {
    throw new TypeError('A transactional clinic store is required.');
  }
  const raw = store.getItem('users');
  if (raw === null || raw === undefined) {
    return { changed: false, version: PERMISSION_SCHEMA_VERSION, users: 0 };
  }
  const users = parseUsers(raw);
  const migrated = users.map(user => {
    const currentVersion = user.permissionSchemaVersion ?? 0;
    if (!Number.isSafeInteger(currentVersion) || currentVersion < 0 || currentVersion > PERMISSION_SCHEMA_VERSION) {
      throw new Error('نسخه ساختار مجوز حساب کاربری معتبر نیست؛ مهاجرت متوقف شد.');
    }
    return {
      ...user,
      permissions: normalizePermissions(user),
      staffId: typeof user.staffId === 'string' && user.staffId.trim() ? user.staffId : null,
      permissionSchemaVersion: PERMISSION_SCHEMA_VERSION,
    };
  });
  const changed = JSON.stringify(users) !== JSON.stringify(migrated);
  if (changed) store.setItem('users', JSON.stringify(migrated));
  return { changed, version: PERMISSION_SCHEMA_VERSION, users: users.length };
}

module.exports = {
  PERMISSION_SCHEMA_VERSION,
  ALL_PERMISSION_IDS,
  ACTIVE_PERMISSION_IDS,
  permissionAllowedForRole,
  normalizePermissions,
  migratePermissionSchema,
};
