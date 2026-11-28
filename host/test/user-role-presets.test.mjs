import test from 'node:test';
import assert from 'node:assert/strict';
import { registerUserRolePresetCommand, listAssignableRolePresets } from '../src/commands/user-role-presets.mjs';

const TARGET = '00000000-0000-4000-8000-000000000002';
const MANAGER = '00000000-0000-4000-8000-000000000001';

function command() {
  const registry = new Map();
  registerUserRolePresetCommand(registry);
  return registry.get('user.role_preset.apply');
}

function catalogueRows(permissionIds, assignable = true) {
  return permissionIds.map((permission_id) => ({ permission_id, assignable }));
}

function clientFor({ version = '4', current = [], onMutation = () => {} } = {}) {
  const calls = [];
  return {
    calls,
    async query(sql, values = []) {
      const query = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ query, values });
      if (query.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
      if (query.includes('FROM dr.users WHERE')) {
        return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
      }
      if (query.includes('FROM dr.user_permission_set_versions')) {
        return { rowCount: 1, rows: [{ version }] };
      }
      if (query.startsWith('SELECT permission_id FROM dr.user_permission_grants')) {
        return { rowCount: current.length, rows: current.map((permission_id) => ({ permission_id })) };
      }
      if (query.startsWith('SELECT permission_id,assignable')) {
        const ids = values[0] || [];
        return { rowCount: ids.length, rows: catalogueRows(ids) };
      }
      if (query.startsWith('DELETE FROM dr.user_permission_grants')
        || query.startsWith('INSERT INTO dr.user_permission_grants')) {
        onMutation(query, values);
        return { rowCount: 1, rows: [] };
      }
      if (query.startsWith('SELECT grant_set_version::text AS version')) {
        return { rowCount: 1, rows: [{ version: '5' }] };
      }
      throw new Error('Unexpected SQL: ' + query);
    },
  };
}

test('only reviewed ordinary staff presets are exposed; Manager/internal presets are absent', () => {
  const presets = listAssignableRolePresets();
  assert.deepEqual(presets.map((preset) => preset.id), [
    'receptionist', 'doctor', 'assistant', 'insurance_manager', 'accountant', 'tech_admin',
  ]);
  for (const preset of presets) {
    assert.equal(new Set(preset.permissionIds).size, preset.permissionIds.length);
  }
  assert.equal(presets.some((preset) => preset.id === 'software_support'), false);
  assert.equal(presets.some((preset) => preset.id === 'manager'), false);
  const expected = {
    receptionist: [
      'patient.directory.search','patient.profile.view','patient.profile.create','patient.profile.edit','patient.form_options.view',
      'patient.referral.view','patient.referral.create','appointment.schedule.view','appointment.create',
      'appointment.edit','appointment.cancel','appointment.archive','appointment.patient_link','treatment.create',
    ],
    doctor: [
      'patient.directory.search','patient.profile.view','patient.form_options.view','patient.medical_history.view','patient.dental_chart.view',
      'patient.dental_chart.edit','appointment.schedule.view','treatment.history.view_today',
      'treatment.history.view_all','treatment.patient_history.view','treatment.create','treatment.clinical.edit',
    ],
    assistant: [
      'patient.directory.search','patient.profile.view','patient.form_options.view','patient.medical_history.view','patient.dental_chart.view',
      'appointment.schedule.view','treatment.history.view_today','treatment.patient_history.view','shift.roster.view',
    ],
    insurance_manager: [
      'patient.referral.view','patient.referral.create','patient.referral.edit',
      'insurance.directory.view','insurance.claims.view','insurance.claim.batch.submit',
    ],
    accountant: [
      'payment.receipts.view_patient','payment.register.view_today','payment.history.view_all','payment.receipt.print',
      'installment.patient.view','installment.register.view_all','accounting.summary.view','accounting.ledger.view',
      'accounting.data.export','expense.register.view','expense.create','payroll.employee.view',
      'payroll.doctor_commission.view','dashboard.financial_summary.view','dashboard.patient_debt_summary.view',
      'report.appointments.view','report.expenses.view','report.insurance_receipts.view','report.debtors.view',
      'report.doctor_performance.view','report.period_financials.view','report.appointments.export',
      'report.expenses.export','report.insurance_receipts.export','report.debtors.export',
      'report.doctor_performance.export','report.period_financials.export','document.installment.preview',
      'document.installment.print','document.payroll.preview','document.payroll.print',
      'document.expense.preview','document.expense.print',
    ],
    tech_admin: ['clinic.feature_lock.view','clinic.feature_lock.change'],
  };
  for (const preset of presets) assert.deepEqual(preset.permissionIds, expected[preset.id]);
});

test('role preset command is Manager-only', async () => {
  const registered = command();
  assert.equal(await registered.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await registered.assertScope({ actor: { isManager: false } }), false);
});

test('replace computes exact before/after diff and writes only canonical assignable IDs', async () => {
  const preset = listAssignableRolePresets().find((item) => item.id === 'receptionist');
  const client = clientFor({ current: ['patient.directory.search', 'expense.create'] });
  const out = await command().operation({
    client,
    actor: { userId: MANAGER },
    payload: {
      targetUserId: TARGET, presetId: 'receptionist', mode: 'replace',
      expectedGrantVersion: '4', reason: 'تنظیم دسترسی اولیه منشی',
    },
  });
  assert.deepEqual(out.auditDetails.revokedPermissionIds, ['expense.create']);
  assert.equal(out.auditDetails.exactBeforeAfterDiff, true);
  const catalogueCall = client.calls.find((call) => call.query.startsWith('SELECT permission_id,assignable'));
  assert.deepEqual(catalogueCall.values[0].slice().sort(), preset.permissionIds.slice().sort());
  assert.equal(client.calls.some((call) => call.query.startsWith('INSERT INTO dr.user_permission_grants')), true);
});

test('preview returns the exact diff without mutating grants', async () => {
  const client = clientFor({ version: '2', current: ['expense.create'] });
  const out = await command().operation({
    client,
    actor: { userId: MANAGER },
    payload: {
      targetUserId: TARGET, presetId: 'receptionist', mode: 'preview',
      expectedGrantVersion: '2', reason: 'پیش‌نمایش دسترسی منشی',
    },
  });
  assert.equal(out.result.mode, 'preview');
  assert.deepEqual(out.result.revokedPermissionIds, ['expense.create']);
  assert.equal(out.auditDetails.previewOnly, true);
  assert.equal(client.calls.some((call) => /^(INSERT|DELETE) INTO dr\\.user_permission_grants/.test(call.query)), false);
});

test('rejects a catalogue response whose IDs differ from the requested preset', async () => {
  const client = {
    async query(sql, values = []) {
      const query = String(sql);
      if (query.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
      if (query.includes('FROM dr.users WHERE')) return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
      if (query.includes('FROM dr.user_permission_set_versions')) return { rowCount: 1, rows: [{ version: '1' }] };
      if (query.startsWith('SELECT permission_id FROM dr.user_permission_grants')) return { rowCount: 0, rows: [] };
      if (query.startsWith('SELECT permission_id,assignable')) {
        return { rowCount: values[0].length, rows: values[0].map((_, index) => ({ permission_id: 'wrong.' + index, assignable: true })) };
      }
      throw new Error('No mutations expected');
    },
  };
  await assert.rejects(command().operation({
    client, actor: { userId: MANAGER },
    payload: {
      targetUserId: TARGET, presetId: 'assistant', mode: 'preview',
      expectedGrantVersion: '1', reason: 'بررسی صحت کاتالوگ نقش',
    },
  }), (error) => error.code === 'ROLE_PRESET_CONTAINS_UNASSIGNABLE_PERMISSION');
});

test('rejects non-assignable catalogue entries', async () => {
  const client = {
    async query(sql, values = []) {
      const query = String(sql);
      if (query.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
      if (query.includes('FROM dr.users WHERE')) return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
      if (query.includes('FROM dr.user_permission_set_versions')) return { rowCount: 1, rows: [{ version: '1' }] };
      if (query.startsWith('SELECT permission_id FROM dr.user_permission_grants')) return { rowCount: 0, rows: [] };
      if (query.startsWith('SELECT permission_id,assignable')) return { rowCount: values[0].length, rows: catalogueRows(values[0]).map((row, index) => ({ ...row, assignable: index !== 0 })) };
      throw new Error('No mutations expected');
    },
  };
  await assert.rejects(command().operation({
    client, actor: { userId: MANAGER },
    payload: {
      targetUserId: TARGET, presetId: 'assistant', mode: 'preview',
      expectedGrantVersion: '1', reason: 'بررسی مجوزهای نقش',
    },
  }), (error) => error.code === 'ROLE_PRESET_CONTAINS_UNASSIGNABLE_PERMISSION');
});

test('cannot target Manager or use an unknown preset', async () => {
  await assert.rejects(command().operation({
    client: { async query() { return { rowCount: 1, rows: [{ user_id: MANAGER, is_manager: true }] }; } },
    actor: { userId: MANAGER },
    payload: {
      targetUserId: MANAGER, presetId: 'receptionist', mode: 'replace',
      expectedGrantVersion: '0', reason: 'تغییر دسترسی کاربر مطب',
    },
  }), (error) => error.code === 'MANAGER_GRANTS_ARE_IMPLICIT');
  await assert.rejects(command().operation({
    client: { query() { throw new Error('Database must not be reached'); } },
    actor: { userId: MANAGER },
    payload: {
      targetUserId: TARGET, presetId: 'software_support', mode: 'replace',
      expectedGrantVersion: '0', reason: 'تغییر دسترسی کاربر مطب',
    },
  }), (error) => error.code === 'INVALID_ROLE_PRESET');
});

test('stale permission version blocks preset before grant mutations', async () => {
  const client = {
    async query(sql) {
      const query = String(sql);
      if (query.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
      if (query.includes('FROM dr.users WHERE')) return { rowCount: 1, rows: [{ user_id: TARGET, is_manager: false }] };
      if (query.includes('FROM dr.user_permission_set_versions')) return { rowCount: 1, rows: [{ version: '9' }] };
      throw new Error('No grant mutation expected');
    },
  };
  await assert.rejects(command().operation({
    client, actor: { userId: MANAGER },
    payload: {
      targetUserId: TARGET, presetId: 'assistant', mode: 'add',
      expectedGrantVersion: '8', reason: 'اعمال الگوی نقش دستیار',
    },
  }), (error) => error.code === 'PERMISSION_SET_VERSION_CONFLICT');
});
