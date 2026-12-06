'use strict';

const permissionRegistry = require('../shared/permission-registry.json');
const PERMISSION_SCHEMA_VERSION = permissionRegistry.permissionSchemaVersion || 22;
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
const PERMISSION_PARENT_IDS = new Map();

function collectPermissionParents(node, parents = []) {
  if (!node || typeof node !== 'object') return;
  const nextParents = typeof node.permission === 'string' ? [...parents, node.permission] : parents;
  if (typeof node.permission === 'string') PERMISSION_PARENT_IDS.set(node.permission, [...parents]);
  for (const child of Array.isArray(node.children) ? node.children : []) collectPermissionParents(child, nextParents);
}
Object.values(permissionRegistry.permissionTree || {}).forEach(node => collectPermissionParents(node));

function normalizePermissionSelection(permissions) {
  const selected = new Set();
  for (const permission of Array.isArray(permissions) ? permissions : []) {
    if (!ACTIVE_PERMISSION_ID_SET.has(permission)) continue;
    selected.add(permission);
    for (const parent of PERMISSION_PARENT_IDS.get(permission) || []) selected.add(parent);
  }
  return ACTIVE_PERMISSION_IDS.filter(permission => selected.has(permission));
}

function hasCompletePermissionTree(permissions) {
  if (!Array.isArray(permissions)) return false;
  const selected = new Set(permissions);
  if (permissions.some(permission => !ACTIVE_PERMISSION_ID_SET.has(permission))) return false;
  for (const permission of selected) {
    if (!(PERMISSION_PARENT_IDS.get(permission) || []).every(parent => selected.has(parent))) return false;
  }
  return true;
}
const permissionPolicy = require('../shared/permission-policy.json');
const MANAGER_ONLY_PERMISSION_IDS = new Set(permissionPolicy.managerOnly);
const UNAVAILABLE_PERMISSION_IDS = new Set(permissionPolicy.unavailable);
const SYSTEM_ONLY_PERMISSION_IDS = new Set(permissionPolicy.systemOnly || []);
const FIXED_PERMISSION_ROLES = new Set(permissionPolicy.fixedPermissionRoles || []);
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
 * Permission reset v18:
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
  // This release supports only the manager and one fixed receptionist account.
  // Other historical employee roles lose all grants and are deactivated below.
  if (user.role !== 'receptionist') return [];
  if (FIXED_PERMISSION_ROLES.has(user.role)) return normalizePermissionSelection(permissionRegistry.roleTemplates[user.role] || []);

  let source = Array.isArray(user.permissions) ? [...user.permissions] : [];
  const schemaVersion = user.permissionSchemaVersion ?? 0;
  if (schemaVersion < 25) {
    // delete_patients was not assignable in earlier schemas; never resurrect a stale grant.
    source = source.filter(permission => permission !== 'delete_patients');
  }
  // Every pre-v18 non-fixed employee account starts with zero page grants; fixed roles use their dedicated template above.
  // The only retained non-page capability is an explicitly granted feature lock
  // on a technical manager account.
  if (schemaVersion < 18) {
    return user.role === 'tech_admin' && source.includes('manage_features')
      ? ['manage_features']
      : [];
  }
  if (schemaVersion < 22 && source.includes('open_patient_record')) {
    const hasDirectoryGrant = ['view_patient_search', 'view_patient_list', 'view_all_patients']
      .some(permission => source.includes(permission));
    // Before schema 22, open_patient_record was nested below view_patients.
    // Remove only the inherited view parent when no directory/search action exists.
    if (!hasDirectoryGrant) source = source.filter(permission => permission !== 'view_patients');
  }
  if (schemaVersion === 23 && source.includes('create_installment_plans') &&
      !source.includes('pay_installments') && !source.includes('manage_installments_restricted')) {
    // Schema 23 temporarily nested plan creation under patient-installment viewing.
    // Remove that inherited grant when upgrading to the corrected independent action.
    source = source.filter(permission => permission !== 'view_patient_installments');
  }
  return normalizePermissionSelection(source.filter(permission =>
    permissionAllowedForRole(permission, user.role) &&
    !MANAGER_ONLY_PERMISSION_IDS.has(permission) &&
    !UNAVAILABLE_PERMISSION_IDS.has(permission) &&
    !SYSTEM_ONLY_PERMISSION_IDS.has(permission)
  ));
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
  const seenClinicRoles = new Set();
  const migrated = users.map(user => {
    const currentVersion = user.permissionSchemaVersion ?? 0;
    if (!Number.isSafeInteger(currentVersion) || currentVersion < 0 || currentVersion > PERMISSION_SCHEMA_VERSION) {
      throw new Error('نسخه ساختار مجوز حساب کاربری معتبر نیست؛ مهاجرت متوقف شد.');
    }
    const supportedRole = ['manager', 'receptionist', 'software_support'].includes(user.role);
    const duplicateClinicRole = ['manager', 'receptionist'].includes(user.role) && seenClinicRoles.has(user.role);
    if (['manager', 'receptionist'].includes(user.role) && !seenClinicRoles.has(user.role)) seenClinicRoles.add(user.role);
    return {
      ...user,
      isActive: user.isActive && supportedRole && !duplicateClinicRole,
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
  normalizePermissionSelection,
  hasCompletePermissionTree,
  normalizePermissions,
  migratePermissionSchema,
};
