import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPatientProfileQuery } from '../src/queries/patient-profile.mjs';
import { QueryAuthorizationError } from '../src/security/query-authorization.mjs';

const patientId = '123e4567-e89b-12d3-a456-426614174000';

test('patient profile query is registered with the exact view permission', () => {
  const registry = registerPatientProfileQuery(new Map());
  assert.equal(registry.get('patient.profile.view').permissionId, 'patient.profile.view');
});

test('patient profile query accepts exactly one supported identifier', async () => {
  const registry = registerPatientProfileQuery(new Map());
  const handler = registry.get('patient.profile.view').query;
  const client = { query: async (_sql, params) => {
    assert.deepEqual(params, [patientId, null]);
    return { rowCount: 0, rows: [] };
  } };
  const result = await handler({ client, criteria: { patientId } });
  assert.deepEqual(result, { items: [], nextCursor: null });
  await assert.rejects(
    () => handler({ client, criteria: { patientId, fileNumber: '1' } }),
    (error) => error instanceof QueryAuthorizationError && error.code === 'PATIENT_IDENTIFIER_REQUIRED',
  );
  await assert.rejects(
    () => handler({ client, criteria: { patientId, rawSql: 'DROP TABLE dr.patients' } }),
    (error) => error instanceof QueryAuthorizationError && error.code === 'INVALID_QUERY_CRITERIA',
  );
});

test('patient profile query maps only the demographic profile projection', async () => {
  const registry = registerPatientProfileQuery(new Map());
  const handler = registry.get('patient.profile.view').query;
  const row = {
    patient_id: patientId, file_number: '1', national_id: '0012345678',
    first_name: 'آزمایش', last_name: 'بیمار', father_name: null,
    birth_date_jalali: '1400-01-01', gender: 'زن', phone: null, mobile: '09120000000',
    address: null, organization_name: null, job: null, education: null,
    marital_status: null, acquaintance: null, referrer: null, primary_doctor_id: null,
    imaging_handed_to_reception: false, registration_date_jalali: '1405-01-01',
    is_active: true, notes: null,
  };
  const client = { query: async () => ({ rowCount: 1, rows: [row] }) };
  const result = await handler({ client, criteria: { fileNumber: '1' } });
  assert.equal(result.items[0].patientId, patientId);
  assert.equal(result.items[0].nationalId, '0012345678');
  assert.equal(result.items[0].registrationDateJalali, '1405-01-01');
  assert.equal(result.items[0].isActive, true);
  assert.equal(result.items.length, 1);
});
