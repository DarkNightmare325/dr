import test from 'node:test';
import assert from 'node:assert/strict';
import { createTreatment, createInsuranceOnlyTreatment, registerInsuranceOnlyTreatmentCommand } from '../src/commands/treatment-create.mjs';
import { registerTreatmentCreateCommand } from '../src/commands/treatment-create.mjs';
import { registerTreatmentPatientHistoryQuery } from '../src/queries/treatment-patient-history.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';
const doctorId = '223e4567-e89b-12d3-a456-426614174000';
const actorId = '323e4567-e89b-12d3-a456-426614174000';
const payload = {
  patientId, doctorStaffId: doctorId, serviceCode: 'FILL-01', serviceName: 'ترمیم',
  serviceDateJalali: '1405-08-06', mode: 'A',
  surfaces: [{ toothNumber: 16, surfaceCode: 'O' }],
};

test('treatment create rejects Mode D and invalid tooth surfaces before database writes', async () => {
  await assert.rejects(() => createTreatment({
    client: { query: async () => ({ rowCount: 1, rows: [{ id: patientId }] }) },
    actor: { userId: actorId, displayName: 'Manager' },
    payload: { ...payload, mode: 'D' },
  }), (error) => error.code === 'MODE_D_REQUIRES_DEDICATED_COMMAND');
  await assert.rejects(() => createTreatment({
    client: { query: async () => ({ rowCount: 1, rows: [{ id: patientId }] }) },
    actor: { userId: actorId, displayName: 'Manager' },
    payload: { ...payload, surfaces: [{ toothNumber: 19, surfaceCode: 'O' }] },
  }), (error) => error.code === 'INVALID_TREATMENT_SURFACE');
});

test('treatment create atomically inserts clinical record, tooth surfaces and initial version', async () => {
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
    if (sql.includes('FROM dr.staff_members')) return { rowCount: 1, rows: [{ id: doctorId }] };
    if (sql.includes('INSERT INTO dr.treatment_events')) return { rowCount: 1, rows: [{ id: '423e4567-e89b-12d3-a456-426614174000' }] };
    return { rowCount: 1, rows: [] };
  } };
  const result = await createTreatment({ client, actor: { userId: actorId, displayName: 'مدیر' }, payload });
  assert.equal(result.status, 'performed');
  assert.equal(calls.filter((x) => x.sql.includes('INSERT INTO dr.')).length, 3);
  assert.ok(calls[1].params[0] === doctorId);
});

test('treatment command and patient-history query are registered with exact permissions', async () => {
  const commands = new Map();
  registerTreatmentCreateCommand(commands);
  assert.equal(commands.get('treatment.create').permissionId, 'treatment.create');
  assert.equal(await commands.get('treatment.create').assertScope({ actor: { isManager: true } }), true);
  const queries = new Map();
  registerTreatmentPatientHistoryQuery(queries);
  const query = queries.get('treatment.patient_history.view');
  assert.equal(query.permissionId, 'treatment.patient_history.view');
  assert.equal(await query.assertScope({ actor: { isManager: true } }), true);
  let params;
  const result = await query.query({
    client: { query: async (_sql, values) => { params = values; return { rows: [] }; } },
    actor: { isManager: false }, criteria: { patientId },
  });
  assert.deepEqual(params, [patientId, false]);
  assert.deepEqual(result.items, []);
});

test('Mode D is accepted only through its separate insurance-only command and stays hidden', async () => {
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM dr.patients')) return { rowCount: 1, rows: [{ id: patientId }] };
    if (sql.includes('FROM dr.staff_members')) return { rowCount: 1, rows: [{ id: doctorId }] };
    if (sql.includes('INSERT INTO dr.treatment_events')) return { rowCount: 1, rows: [{ id: '423e4567-e89b-12d3-a456-426614174000' }] };
    return { rowCount: 1, rows: [] };
  } };
  const result = await createInsuranceOnlyTreatment({
    client, actor: { userId: actorId, displayName: 'مدیر' },
    payload: { ...payload, mode: 'D', insurerNameSnapshot: 'بیمه نمونه',
      referralNumberSnapshot: 'R-1', policyNumberSnapshot: 'P-1' },
  });
  assert.equal(result.mode, 'D');
  const insert = calls.find((x) => x.sql.includes('INSERT INTO dr.treatment_events'));
  assert.equal(insert.params[12], true);
  assert.equal(insert.params[13], 'بیمه نمونه');
  const registry = new Map();
  registerInsuranceOnlyTreatmentCommand(registry);
  assert.equal(registry.get('treatment.insurance_only.create').permissionId, 'treatment.insurance_only.create');
});
