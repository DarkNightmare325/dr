'use strict';

const permissionRegistry = require('../shared/permission-registry.json');
const PERMISSION_SCHEMA_VERSION = 16;
const ALL_PERMISSION_IDS = Object.freeze(Object.keys(permissionRegistry.permissions));
const KNOWN_PERMISSION_IDS = new Set(ALL_PERMISSION_IDS);
const permissionPolicy = require('../shared/permission-policy.json');
const MANAGER_ONLY_PERMISSION_IDS = new Set(permissionPolicy.managerOnly);
const UNAVAILABLE_PERMISSION_IDS = new Set(permissionPolicy.unavailable);
const SYSTEM_ONLY_PERMISSION_IDS = new Set(permissionPolicy.systemOnly || []);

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

function normalizePermissions(user) {
  if (user.permissions !== undefined &&
      (!Array.isArray(user.permissions) || user.permissions.some(permission => typeof permission !== 'string'))) {
    throw new Error('فهرست مجوزهای قدیمی ساختار معتبری ندارد؛ مهاجرت بدون تغییر متوقف شد.');
  }

  // Manager is a system-wide owner, not a role whose authority depends on
  // whichever permission IDs happened to exist when the account was created.
  if (user.role === 'manager') return [...ALL_PERMISSION_IDS];
  if (user.role === 'software_support') return [];

  const source = Array.isArray(user.permissions) ? [...user.permissions] : [];
  const sourceSchemaVersion = user.permissionSchemaVersion ?? 0;
  if (sourceSchemaVersion < PERMISSION_SCHEMA_VERSION) {
    // Expand historical one-bit management grants before retiring them.
    const legacyCrudExpansions = {
      manage_tariffs: [
        'view_tariffs', 'create_tariffs', 'edit_tariffs', 'delete_tariffs', 'approve_tariffs',
        'view_insurance_services', 'create_insurance_services', 'edit_insurance_services',
        'delete_insurance_services', 'approve_insurance_services',
        'view_referral_letters', 'create_referral_letters', 'edit_referral_letters',
      ],
      manage_staff: ['view_staff', 'create_staff', 'edit_staff', 'delete_staff'],
      manage_shifts: ['view_shifts', 'create_shifts', 'edit_shifts', 'delete_shifts', 'approve_shifts'],
      manage_inventory: [
        'view_inventory', 'create_inventory_items', 'edit_inventory_items',
        'delete_inventory_items', 'adjust_inventory', 'view_inventory_transactions',
      ],
      manage_installments: [
        'view_installments', 'view_all_installments', 'view_patient_installments',
        'create_installment_plans', 'edit_installment_plans', 'void_installment_plans', 'pay_installments',
      ],
      manage_installments_restricted: ['pay_installments'],
      manage_expenses: ['view_expenses', 'create_expenses'],
    };
    for (const [legacyPermission, expandedPermissions] of Object.entries(legacyCrudExpansions)) {
      if (source.includes(legacyPermission)) source.push(...expandedPermissions);
    }

    // Previous renderer code implicitly granted these defaults to every
    // accountant. Persist them once as explicit capabilities, not role bypasses.
    if (user.role === 'accountant') {
      source.push(
        'view_dashboard',
        'view_installments', 'view_all_installments', 'view_patient_installments',
        'create_installment_plans', 'edit_installment_plans', 'void_installment_plans', 'pay_installments',
      );
    }
  }

  if (sourceSchemaVersion < 8) {
    if (source.includes('void_payments') && !source.includes('delete_payments')) source.push('delete_payments');
    if (source.includes('edit_patients') && (source.includes('view_insurance') || source.includes('manage_tariffs'))) {
      source.push('create_referral_letters', 'edit_referral_letters');
    }
  }
  const permissions = [...new Set(source)].filter(permission =>
    KNOWN_PERMISSION_IDS.has(permission) &&
    !MANAGER_ONLY_PERMISSION_IDS.has(permission) &&
    !UNAVAILABLE_PERMISSION_IDS.has(permission) &&
    !SYSTEM_ONLY_PERMISSION_IDS.has(permission)
  );

  // Keep the one-time compatibility rule for accounts predating schema v1.
  // Schema-v1 accounts have already been migrated and must not gain new grants.
  if ((user.permissionSchemaVersion ?? 0) < 1 &&
      user.role !== 'receptionist' &&
      permissions.includes('view_insurance') &&
      !permissions.includes('manage_hidden_treatments')) {
    permissions.push('manage_hidden_treatments');
  }

  // Keep older receptionist accounts aligned with the current directory workflow.
  // Schema 10 removed dashboard access and historically granted national-ID visibility;
  // schema 11 enabled patient-directory reads; schema 12 added scoped ledger visibility;
  // schema 13 added the historical clinic-wide patient grant, patient printing
  // and assistant selection; schema 14 removed default national-ID visibility;
  // schema 15 removes the legacy clinic-wide history grant; schema 16 expands
  // legacy management aliases into explicit form/action grants. Explicit grants
  // made after each migration are retained on subsequent migrations.
  if (user.role === 'receptionist') {
    const receptionistPermissions = [...permissions];
    if ((user.permissionSchemaVersion ?? 0) < 10) {
      const dashboardIndex = receptionistPermissions.indexOf('view_dashboard');
      if (dashboardIndex >= 0) receptionistPermissions.splice(dashboardIndex, 1);
      if (!receptionistPermissions.includes('view_national_id')) receptionistPermissions.push('view_national_id');
    }
    if ((user.permissionSchemaVersion ?? 0) < 11 &&
        !receptionistPermissions.includes('view_patients')) {
      receptionistPermissions.push('view_patients');
    }
    if ((user.permissionSchemaVersion ?? 0) < 12 &&
        !receptionistPermissions.includes('view_patient_payment_balance')) {
      receptionistPermissions.push('view_patient_payment_balance');
    }
    if ((user.permissionSchemaVersion ?? 0) < 13) {
      for (const permission of ['view_all_patients', 'print_patients', 'select_assistants']) {
        if (!receptionistPermissions.includes(permission)) receptionistPermissions.push(permission);
      }
      // Receptionists may register/pay the selected patient's installments, but
      // the detailed plan/status view remains a separately granted capability.
      const installmentDetailsIndex = receptionistPermissions.indexOf('view_patient_installments');
      if (installmentDetailsIndex >= 0) receptionistPermissions.splice(installmentDetailsIndex, 1);
    }
    if ((user.permissionSchemaVersion ?? 0) < 14) {
      const nationalIdIndex = receptionistPermissions.indexOf('view_national_id');
      if (nationalIdIndex >= 0) receptionistPermissions.splice(nationalIdIndex, 1);
    }
    if ((user.permissionSchemaVersion ?? 0) < 15) {
      const clinicWideHistoryIndex = receptionistPermissions.indexOf('view_all_patients');
      if (clinicWideHistoryIndex >= 0) receptionistPermissions.splice(clinicWideHistoryIndex, 1);
    }
    return receptionistPermissions;
  }
  return permissions;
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
    const permissions = normalizePermissions(user);
    return {
      ...user,
      permissions,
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
  normalizePermissions,
  migratePermissionSchema,
};
