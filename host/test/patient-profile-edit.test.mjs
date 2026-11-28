import test from 'node:test';
import assert from 'node:assert/strict';
import {
  editPatientProfile,
  normalizePatientEditPayload,
  registerPatientProfileEditCommand,
} from '../src/commands/patient-profile-edit.mjs';
import { CommandAuthorizationError } from '../src/security/command-authorization.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';

test('patient profile edit is registered behind its exact permission and manager scope', async () => {
  const entry = registerPatientProfileEditCommand(new Map()).get('patient.profile.edit');
  assert.equal(entry.permissionId, 'patient.profile.edit');
  assert.equal(entry.entityType, 'patient');
  assert.equal(await entry.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await entry.assertScope({ actor: { isManager: false } }), true);
});

test('edit accepts only a non-empty allowlisted partial profile', () => {
  assert.deepEqual(normalizePatientEditPayload({ firstName: '  آزاده  ', nationalId: '۰۰۱۲۳۴۵۶۷۸' }), {
    first_name: 'آزاده', national_id_normalized: '0012345678',
  });
  for (const payload of [{}, { fileNumber: '2' }, { isActive: false }, { firstName: '' }, { nationalId: '123' }]) {
    assert.throws(() => normalizePatientEditPayload(payload), CommandAuthorizationError);
  }
});

test('edit uses bound parameters, updates only requested fields and returns a safe snapshot', async () => {
  let statement;
  const client = { query: async (sql, params) => {
    statement = { sql, params };
    return { rowCount: 1, rows: [{
      patient_id: patientId, file_number: '8', first_name: 'آزاده',
      last_name: 'نمونه', national_id: '0012345678',
    }] };
  } };
  const result = await editPatientProfile({
    client, actor: { isManager: true }, payload: { patientId, firstName: 'آزاده', mobile: '09120000000' },
  });
  assert.match(statement.sql, /"first_name" = \$1/);
  assert.match(statement.sql, /"mobile" = \$2/);
  assert.deepEqual(statement.params, ['آزاده', '09120000000', patientId]);
  assert.equal(result.entityId, patientId);
  assert.equal(result.fileNumber, '8');
});

test('edit rejects malformed target and maps duplicate national identity to conflict', async () => {
  const client = { query: async () => {
    const error = new Error('duplicate'); error.code = '23505';
    error.constraint = 'patients_national_id_unique'; throw error;
  } };
  await assert.rejects(
    editPatientProfile({ client, payload: { patientId: 'bad', firstName: 'نام' } }),
    (error) => error.code === 'INVALID_PATIENT_ID',
  );
  await assert.rejects(
    editPatientProfile({ client, actor: { isManager: true }, payload: { patientId, nationalId: '0012345678' } }),
    (error) => error.code === 'PATIENT_NATIONAL_ID_EXISTS' && error.status === 409,
  );
});

test('patient edit preserves unchanged inactive historical choices and rejects a new inactive choice', async () => {
  const calls = [];
  const client = { query: async (sql, params = []) => {
    const query = String(sql);
    calls.push({ query, params });
    if (query.startsWith('SELECT education, marital_status, acquaintance')) {
      return { rowCount: 1, rows: [{ education: 'تحصیلات قدیمی', marital_status: 'وضعیت قدیمی', acquaintance: null }] };
    }
    if (query.includes('patient_profile_options')) return { rowCount: 0, rows: [] };
    if (query.startsWith('UPDATE dr.patients')) return { rowCount: 1, rows: [{
      patient_id: patientId, file_number: '8', first_name: 'آزاده', last_name: 'نمونه', national_id: '0012345678',
    }] };
    throw new Error('Unexpected SQL: ' + query);
  } };
  await editPatientProfile({ client, actor: { isManager: true }, payload: { patientId, education: 'تحصیلات قدیمی' } });
  assert.equal(calls.some((call) => call.query.includes('patient_profile_options')), false);
  calls.length = 0;
  await assert.rejects(editPatientProfile({ client, actor: { isManager: true },
    payload: { patientId, education: 'گزینهٔ غیرفعال جدید' } }), (error) => error.code === 'INVALID_EDUCATION');
  assert.equal(calls.some((call) => call.query.startsWith('UPDATE dr.patients')), false);
});

test('missing patient produces a not-found response', async () => {
  await assert.rejects(
    editPatientProfile({
      client: { query: async () => ({ rowCount: 0, rows: [] }) },
      actor: { isManager: true },
      payload: { patientId, mobile: '09120000000' },
    }),
    (error) => error.code === 'PATIENT_NOT_FOUND' && error.status === 404,
  );
});
