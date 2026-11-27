import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPatientMedicalHistoryQuery } from '../src/queries/patient-medical-history.mjs';
import { normalizeMedicalHistoryPayload, editPatientMedicalHistory, registerPatientMedicalHistoryCommand } from '../src/commands/patient-medical-history.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';

test('medical-history query requires the exact patient identifier and permission', async () => {
  const entry = registerPatientMedicalHistoryQuery(new Map()).get('patient.medical_history.view');
  assert.equal(entry.permissionId, 'patient.medical_history.view');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ actor: { isManager: false } }), false);
  let params;
  const result = await entry.query({
    client: { query: async (_sql, p) => { params = p; return { rowCount: 0, rows: [] }; } },
    criteria: { patientId },
  });
  assert.deepEqual(params, [patientId]);
  assert.deepEqual(result.items[0].allergies, []);
});

test('medical history payload validates arrays, duplicate values and private fields', () => {
  const normalized = normalizeMedicalHistoryPayload({
    patientId, allergies: ['پنی‌سیلین'], chronicConditions: [], medications: ['دارو'],
  });
  assert.deepEqual(normalized.allergies, ['پنی‌سیلین']);
  assert.throws(() => normalizeMedicalHistoryPayload({
    patientId, allergies: ['x', 'x'], chronicConditions: [], medications: [],
  }), (error) => error.code === 'DUPLICATE_ALLERGIES');
  assert.throws(() => normalizeMedicalHistoryPayload({
    patientId, allergies: [], chronicConditions: [], medications: [], financialBalance: 100,
  }), (error) => error.code === 'UNEXPECTED_MEDICAL_HISTORY_FIELD');
});

test('medical-history edit uses parameterized upsert and actor identity', async () => {
  const entry = registerPatientMedicalHistoryCommand(new Map()).get('patient.medical_history.edit');
  assert.equal(entry.permissionId, 'patient.medical_history.edit');
  let call;
  const result = await editPatientMedicalHistory({
    client: { query: async (sql, params) => {
      call = { sql, params }; return { rowCount: 1, rows: [{ patient_id: patientId }] };
    } },
    actor: { userId: '223e4567-e89b-12d3-a456-426614174000', isManager: true },
    payload: { patientId, allergies: [], chronicConditions: ['دیابت'], medications: [], notes: 'ثبت شد' },
  });
  assert.match(call.sql, /ON CONFLICT \(patient_id\) DO UPDATE/);
  assert.equal(call.params[0], patientId);
  assert.equal(call.params[5], '223e4567-e89b-12d3-a456-426614174000');
  assert.deepEqual(result, { entityId: patientId, updated: true });
});
