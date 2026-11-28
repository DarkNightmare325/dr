import test from 'node:test';
import assert from 'node:assert/strict';
import { editTreatmentClinical, registerTreatmentClinicalEditCommand } from '../src/commands/treatment-clinical-edit.mjs';

const treatmentId = '123e4567-e89b-12d3-a456-426614174000';
const doctorId = '223e4567-e89b-12d3-a456-426614174000';
const actorId = '323e4567-e89b-12d3-a456-426614174000';

test('clinical edit requires reason and rejects financial or unknown fields', async () => {
  await assert.rejects(() => editTreatmentClinical({
    client: { query: async () => ({ rowCount: 0, rows: [] }) },
    actor: { userId: actorId, isManager: true }, payload: { treatmentId, changeReason: 'اصلاح', amount: 100 },
  }), (error) => error.code === 'INVALID_TREATMENT_EDIT_PAYLOAD');
  await assert.rejects(() => editTreatmentClinical({
    client: { query: async () => ({ rowCount: 0, rows: [] }) },
    actor: { userId: actorId, isManager: true }, payload: { treatmentId, serviceName: 'اصلاح' },
  }), (error) => error.code === 'CHANGE_REASON_REQUIRED');
});

test('clinical edit appends a version and never updates financial columns', async () => {
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT id, patient_id::text AS patient_id, doctor_staff_id')) return { rowCount: 1, rows: [{
      id: treatmentId, patient_id: '423e4567-e89b-12d3-a456-426614174000', doctor_staff_id: doctorId, assistant_staff_id: null,
      performed_service_code: 'A1', performed_service_name_snapshot: 'قبلی',
      service_date_jalali: '1405-08-06', local_time: null, clinical_notes: null,
      current_clinical_version: 1,
    }] };
    if (sql.startsWith('SELECT id FROM dr.staff_members')) return { rowCount: 1, rows: [{ id: doctorId }] };
    return { rowCount: 1, rows: [] };
  } };
  const workdayDates = [];
  const result = await editTreatmentClinical({
    client, actor: { userId: actorId, isManager: true },
    assertWorkdaysOpen: async (_client, options) => { workdayDates.push(options.datesJalali); },
    payload: { treatmentId, serviceName: 'ترمیم جدید', serviceDateJalali: '1405-08-07', changeReason: 'اصلاح عنوان خدمت' },
  });
  assert.equal(result.clinicalVersion, 2);
  assert.deepEqual(workdayDates, [['1405-08-06', '1405-08-07']]);
  assert.ok(calls.some((x) => x.sql.includes('INSERT INTO dr.treatment_clinical_versions')));
  const update = calls.find((x) => x.sql.startsWith('UPDATE dr.treatment_events SET'));
  assert.ok(update);
  assert.doesNotMatch(update.sql, /amount|share|discount|balance/i);
});

test('clinical edit command is registered under its dedicated permission', () => {
  const registry = new Map();
  registerTreatmentClinicalEditCommand(registry);
  assert.equal(registry.get('treatment.clinical.edit').permissionId, 'treatment.clinical.edit');
});
