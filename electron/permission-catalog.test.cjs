'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../shared/permission-registry.json');
const policy = require('../shared/permission-policy.json');

const ACTIONS = ['view', 'create', 'edit', 'delete'];

test('every form explicitly defines view, create, edit, and delete slots', () => {
  assert.ok(registry.resources && typeof registry.resources === 'object');
  assert.ok(Object.keys(registry.resources).length > 0);

  for (const [resourceId, resource] of Object.entries(registry.resources)) {
    assert.ok(resource.label && typeof resource.label === 'string', resourceId + ' must have a label');
    assert.ok(resource.operations && typeof resource.operations === 'object', resourceId + ' must define operations');
    assert.deepEqual(Object.keys(resource.operations).sort(), [...ACTIONS].sort(), resourceId + ' must define all CRUD slots');
    for (const action of ACTIONS) {
      const permission = resource.operations[action];
      assert.ok(permission === null || typeof permission === 'string', resourceId + '.' + action + ' must be a permission ID or null');
    }
  }
});

test('CRUD permission IDs exist in the central permission registry', () => {
  const registered = new Set(Object.keys(registry.permissions));
  for (const [resourceId, resource] of Object.entries(registry.resources)) {
    for (const [action, permission] of Object.entries(resource.operations)) {
      if (permission === null) continue;
      assert.ok(registered.has(permission), resourceId + '.' + action + ' references unknown permission ' + permission);
    }
  }
});

test('one permission is not reused for multiple form operations', () => {
  const owners = new Map();
  for (const [resourceId, resource] of Object.entries(registry.resources)) {
    for (const [action, permission] of Object.entries(resource.operations)) {
      if (permission === null) continue;
      const owner = resourceId + '.' + action;
      assert.equal(owners.has(permission), false, permission + ' is shared by ' + owners.get(permission) + ' and ' + owner);
      owners.set(permission, owner);
    }
  }
});

test('soft-deactivation operations are labeled accurately in the form CRUD matrix', () => {
  for (const resourceId of ['insurance_companies', 'insurance_services', 'tariffs', 'inventory', 'staff', 'users']) {
    assert.equal(registry.resources[resourceId].operationLabels.delete, 'غیرفعال‌سازی', resourceId + ' must label soft deletion as deactivation');
  }
  assert.equal(registry.resources.installment_plans.operationLabels.delete, 'ابطال');
});

test('installment plan list visibility is distinct from patient-scoped installment detail visibility', () => {
  assert.equal(registry.resources.installment_plans.operations.view, 'view_installments');
  assert.notEqual(registry.resources.installment_plans.operations.view, 'view_patient_installments');
  assert.ok(registry.permissions.view_patient_installments);
});

test('workflow and system permissions remain outside the form CRUD matrix', () => {
  const crudIds = new Set(
    Object.values(registry.resources).flatMap((resource) => Object.values(resource.operations).filter(Boolean))
  );
  for (const permission of ['cancel_appointments', 'approve_appointments', 'submit_insurance_claims',
    'receive_insurance_payments', 'print_reports', 'export_reports', 'manage_hidden_treatments']) {
    assert.ok(registry.permissions[permission], permission + ' must remain registered');
    assert.equal(crudIds.has(permission), false, permission + ' is a specialized workflow permission');
  }
  assert.ok(Array.isArray(policy.managerOnly));
  assert.ok(Array.isArray(policy.unavailable));
  assert.ok(Array.isArray(policy.systemOnly));
  assert.ok(policy.unavailable.includes('approve_appointments'), 'approval stays disabled until the real workflow exists');
  assert.equal(registry.roleTemplates.receptionist.includes('approve_appointments'), false, 'new receptionist accounts must not receive the placeholder grant');
});
