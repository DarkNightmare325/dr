import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePermissionEditPayload, registerUserPermissionEditCommand } from '../src/commands/user-permissions.mjs';
import { hasPatientIdentifierResourceScope, hasPatientResourceScope, hasInsurerResourceScope, hasDoctorResourceScope, hasStaffResourceScope, hasAnyStaffResourceScope } from '../src/security/resource-scope.mjs';

const MANAGER = '00000000-0000-4000-8000-000000000001';
const TARGET = '00000000-0000-4000-8000-000000000002';
const PATIENT = '00000000-0000-4000-8000-000000000003';
const DOCTOR = '00000000-0000-4000-8000-000000000004';
const INSURER = '00000000-0000-4000-8000-000000000005';
const STAFF = '00000000-0000-4000-8000-000000000006';

test('patient scope accepts an explicit patient assignment and denies an absent assignment', async () => {
  let allowed = true;
  const client = { async query(sql, values) {
    assert.match(String(sql), /user_patient_scope_grants/);
    assert.match(String(sql), /user_doctor_scope_grants/);
    assert.deepEqual(values, [TARGET, PATIENT]);
    return { rowCount: 1, rows: [{ allowed }] };
  } };
  assert.equal(await hasPatientResourceScope(client, { userId: TARGET, isManager: false }, PATIENT), true);
  allowed = false;
  assert.equal(await hasPatientResourceScope(client, { userId: TARGET, isManager: false }, PATIENT), false);
});

test('patient file-number lookup is scoped by the same direct/assigned-doctor relation', async () => {
  let values;
  const client = { async query(sql, params) {
    assert.ok(String(sql).includes('p.file_number = $3::bigint'));
    assert.match(String(sql), /user_doctor_scope_grants/);
    values = params;
    return { rowCount: 1, rows: [{ allowed: true }] };
  } };
  assert.equal(await hasPatientIdentifierResourceScope(client, { userId: TARGET }, { fileNumber: '12' }), true);
  assert.deepEqual(values, [TARGET, null, '12']);
  assert.equal(await hasPatientIdentifierResourceScope(client, { userId: TARGET }, {}), false);
});

test('Manager scope bypass is explicit and does not execute scope SQL', async () => {
  const client = { async query() { throw new Error('Manager must not require scope rows'); } };
  assert.equal(await hasPatientResourceScope(client, { isManager: true }, PATIENT), true);
  assert.equal(await hasInsurerResourceScope(client, { isManager: true }, INSURER), true);
  assert.equal(await hasStaffResourceScope(client, { isManager: true }, STAFF), true);
  assert.equal(await hasAnyStaffResourceScope(client, { isManager: true }), true);
});

test('insurer scopes are independent of patient and doctor assignments', async () => {
  const client = { async query(sql, params) {
    assert.match(String(sql), /user_insurer_scope_grants/);
    assert.deepEqual(params, [TARGET, INSURER]);
    return { rowCount: 1, rows: [{ allowed: true }] };
  } };
  assert.equal(await hasInsurerResourceScope(client, { userId: TARGET }, INSURER), true);
});

test('Manager may atomically assign/revoke patient, doctor and insurer resource scopes under a scope version', async () => {
  const payload = {
    targetUserId: TARGET, expectedGrantVersion: '3', expectedScopeVersion: '9',
    grantPatientIds: [PATIENT], revokePatientIds: [],
    grantDoctorIds: [DOCTOR], revokeDoctorIds: [],
    grantInsurerIds: [], revokeInsurerIds: [INSURER],
    grantStaffIds: [STAFF], revokeStaffIds: [],
    reason: 'تغییر محدوده دسترسی کاربر',
  };
  const normalized = normalizePermissionEditPayload(payload);
  assert.equal(normalized.scopeChangeCount, 4);

  const statements = [];
  const client = { async query(sql, values = []) {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    statements.push({ q, values });
    if (q.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
    if (q.includes('pg_advisory_xact_lock(hashtextextended')) return { rowCount: 1, rows: [] };
    if (q.includes('FROM dr.user_permission_set_versions')) return { rowCount: 1, rows: [{ grant_version: '3' }] };
    if (q.includes('FROM dr.user_resource_scope_set_versions')) {
      const count = statements.filter((x) => x.q.includes('FROM dr.user_resource_scope_set_versions')).length;
      return { rowCount: 1, rows: [{ scope_version: count === 1 ? '9' : '13' }] };
    }
    if (q.startsWith('SELECT permission_id, assignable')) return { rowCount: 0, rows: [] };
    if (q.startsWith('INSERT INTO dr.user_patient_scope_grants')) return { rowCount: 1, rows: [{ scope_id: PATIENT }] };
    if (q.startsWith('INSERT INTO dr.user_doctor_scope_grants')) return { rowCount: 1, rows: [{ scope_id: DOCTOR }] };
    if (q.startsWith('DELETE FROM dr.user_insurer_scope_grants')) return { rowCount: 1, rows: [{ scope_id: INSURER }] };
    if (q.startsWith('INSERT INTO dr.user_staff_scope_grants')) return { rowCount: 1, rows: [{ scope_id: STAFF }] };
    if (q.startsWith('SELECT grant_set_version::text')) return { rowCount: 1, rows: [{ grant_version: '3' }] };
    throw new Error('Unexpected SQL: ' + q);
  } };

  const registry = new Map();
  registerUserPermissionEditCommand(registry);
  const out = await registry.get('user.permissions.edit').operation({
    client, actor: { userId: MANAGER, isManager: true }, payload,
  });
  assert.equal(out.result.scopeVersion, '13');
  assert.deepEqual(out.result.grantedResourceScopeIds, { patient: [PATIENT], doctor: [DOCTOR], insurer: [], staff: [STAFF] });
  assert.deepEqual(out.result.revokedResourceScopeIds, { patient: [], doctor: [], insurer: [INSURER], staff: [] });
  assert.equal(out.auditDetails.scopeSetVersionBefore, '9');
  assert.equal(out.auditDetails.scopeSetVersionAfter, '13');
  assert.ok(statements.findIndex((x) => x.q.includes('pg_advisory_xact_lock')) < statements.findIndex((x) => x.q.includes('FROM dr.user_resource_scope_set_versions')));
});

test('stale scope version prevents resource-scope changes before any insert/delete', async () => {
  const calls = [];
  const client = { async query(sql) {
    const q = String(sql).replace(/\s+/g, ' ').trim();
    calls.push(q);
    if (q.includes('FROM dr.users WHERE user_id = $1::uuid FOR UPDATE')) return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
    if (q.includes('pg_advisory_xact_lock(hashtextextended')) return { rowCount: 1, rows: [] };
    if (q.includes('FROM dr.user_permission_set_versions')) return { rowCount: 1, rows: [{ grant_version: '3' }] };
    if (q.includes('FROM dr.user_resource_scope_set_versions')) return { rowCount: 1, rows: [{ scope_version: '10' }] };
    throw new Error('Unexpected SQL: ' + q);
  } };
  const registry = new Map();
  registerUserPermissionEditCommand(registry);
  await assert.rejects(registry.get('user.permissions.edit').operation({
    client, actor: { userId: MANAGER, isManager: true },
    payload: {
      targetUserId: TARGET, expectedGrantVersion: '3', expectedScopeVersion: '9',
      grantDoctorIds: [DOCTOR], reason: 'تخصیص پزشک به کاربر',
    },
  }), (error) => error.code === 'RESOURCE_SCOPE_VERSION_CONFLICT' && error.status === 409);
  assert.equal(calls.some((q) => q.startsWith('INSERT INTO') || q.startsWith('DELETE FROM')), false);
});

test('doctor resource scope is independent and denies another doctor', async () => {
  let allowed = true;
  let values;
  const client = { async query(sql, params) {
    assert.match(String(sql), /user_doctor_scope_grants/);
    values = params;
    return { rowCount: 1, rows: [{ allowed }] };
  } };
  assert.equal(await hasDoctorResourceScope(client, { userId: TARGET, isManager: false }, DOCTOR), true);
  assert.deepEqual(values, [TARGET, DOCTOR]);
  allowed = false;
  assert.equal(await hasDoctorResourceScope(client, { userId: TARGET, isManager: false }, DOCTOR), false);
});

test('Manager doctor-scope bypass avoids database access', async () => {
  const client = { async query() { throw new Error('Manager must bypass doctor scope rows'); } };
  assert.equal(await hasDoctorResourceScope(client, { isManager: true }, DOCTOR), true);
});

test('staff scope is independent and denies an unassigned employee record', async () => {
  let allowed = true;
  let values;
  const client = { async query(sql, params) {
    assert.match(String(sql), /user_staff_scope_grants/);
    values = params;
    return { rowCount: 1, rows: [{ allowed }] };
  } };
  assert.equal(await hasStaffResourceScope(client, { userId: TARGET }, STAFF), true);
  assert.deepEqual(values, [TARGET, STAFF]);
  allowed = false;
  assert.equal(await hasStaffResourceScope(client, { userId: TARGET }, STAFF), false);
});

test('hasAnyStaffResourceScope is false for an empty ordinary-account scope set', async () => {
  const client = { async query(sql, params) {
    assert.match(String(sql), /user_staff_scope_grants/);
    assert.deepEqual(params, [TARGET]);
    return { rowCount: 1, rows: [{ allowed: false }] };
  } };
  assert.equal(await hasAnyStaffResourceScope(client, { userId: TARGET }), false);
});

test('any patient-or-doctor scope is required for dashboard patient/appointment aggregates', async () => {
  const { hasAnyPatientOrDoctorResourceScope } = await import('../src/security/resource-scope.mjs');
  const client = { async query(sql, params) {
    assert.match(String(sql), /user_patient_scope_grants/);
    assert.match(String(sql), /user_doctor_scope_grants/);
    assert.deepEqual(params, [TARGET]);
    return { rows: [{ allowed: true }] };
  } };
  assert.equal(await hasAnyPatientOrDoctorResourceScope(client, { userId: TARGET }), true);
  const denied = { query: async () => ({ rows: [{ allowed: false }] }) };
  assert.equal(await hasAnyPatientOrDoctorResourceScope(denied, { userId: TARGET }), false);
  const manager = { query: async () => { throw new Error('Manager bypass must not query'); } };
  assert.equal(await hasAnyPatientOrDoctorResourceScope(manager, { isManager: true }), true);
});

test('any insurer scope is required for the unfiltered insurer directory', async () => {
  const { hasAnyInsurerResourceScope } = await import('../src/security/resource-scope.mjs');
  const client = { async query(sql, params) {
    assert.match(String(sql), /user_insurer_scope_grants/);
    assert.deepEqual(params, [TARGET]);
    return { rows: [{ allowed: true }] };
  } };
  assert.equal(await hasAnyInsurerResourceScope(client, { userId: TARGET }), true);
  const denied = { query: async () => ({ rows: [{ allowed: false }] }) };
  assert.equal(await hasAnyInsurerResourceScope(denied, { userId: TARGET }), false);
  const manager = { query: async () => { throw new Error('Manager bypass must not query resource grants'); } };
  assert.equal(await hasAnyInsurerResourceScope(manager, { isManager: true }), true);
});
