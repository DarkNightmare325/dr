import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CommandAuthorizationError,
} from '../src/security/command-authorization.mjs';
import {
  normalizePatientCreatePayload,
  registerPatientProfileCreateCommand,
} from '../src/commands/patient-profile.mjs';
import { createCoreCommandRegistry } from '../src/commands/registry.mjs';

const VALID_PAYLOAD = Object.freeze({
  firstName: '  نرگس ',
  lastName: ' رضایی ',
  nationalId: '۱۲۳۴۵۶۷۸۹۰',
  birthDateJalali: '۱۴۰۵/۰۱/۰۲',
  gender: 'زن',
  mobile: '۰۹۱۲۱۲۳۴۵۶۷',
  address: 'تهران',
});

test('patient create uses its exact assignable permission without a hidden Manager-only ceiling', async () => {
  const registry = createCoreCommandRegistry();
  const command = registry.get('patient.profile.create');
  assert.ok(command);
  assert.equal(command.permissionId, 'patient.profile.create');
  assert.equal(command.entityType, 'patient');
  assert.equal(await command.assertScope({ actor: { isManager: true } }), true);
  assert.equal(await command.assertScope({ actor: { isManager: false }, payload: { firstName: 'Test' } }), true);
});

test('patient create normalizes Persian digits and canonical Jalali birth date', () => {
  const result = normalizePatientCreatePayload(VALID_PAYLOAD);
  assert.equal(result.firstName, 'نرگس');
  assert.equal(result.lastName, 'رضایی');
  assert.equal(result.nationalId, '1234567890');
  assert.equal(result.birthDateJalali, '1405-01-02');
  assert.equal(result.gender, 'زن');
  assert.equal(result.mobile, '۰۹۱۲۱۲۳۴۵۶۷');
  assert.equal(result.mobile, VALID_PAYLOAD.mobile);
  assert.equal(result.address, 'تهران');
  assert.equal(result.phone, null);
  assert.equal(result.imagingHandedToReception, false);
  assert.equal(Object.hasOwn(result, 'fileNumber'), false);
  assert.equal(Object.hasOwn(result, 'registrationDateJalali'), false);
});

test('patient create rejects absent/malformed national ID and unexpected client-controlled fields', () => {
  assert.throws(
    () => normalizePatientCreatePayload({ firstName: 'نام', lastName: 'خانوادگی' }),
    (error) => error instanceof CommandAuthorizationError && error.code === 'INVALID_NATIONAL_ID',
  );
  assert.throws(
    () => normalizePatientCreatePayload({ ...VALID_PAYLOAD, nationalId: '۱۲۳۴۵۶' }),
    (error) => error instanceof CommandAuthorizationError && error.code === 'INVALID_NATIONAL_ID',
  );
  assert.throws(
    () => normalizePatientCreatePayload({ ...VALID_PAYLOAD, fileNumber: 999 }),
    (error) => error instanceof CommandAuthorizationError && error.code === 'UNEXPECTED_PATIENT_FIELD',
  );
});

test('patient create rejects invalid date, gender, doctor ID and imaging flag', () => {
  for (const payload of [
    { ...VALID_PAYLOAD, birthDateJalali: '۱۴۰۵/۱۲/۳۰' },
    { ...VALID_PAYLOAD, gender: 'نامشخص' },
    { ...VALID_PAYLOAD, primaryDoctorId: 'not-a-uuid' },
    { ...VALID_PAYLOAD, imagingHandedToReception: 'yes' },
  ]) {
    assert.throws(() => normalizePatientCreatePayload(payload), CommandAuthorizationError);
  }
});

test('patient create rejects a dropdown value that is not active', async () => {
  const command = createCoreCommandRegistry().get('patient.profile.create');
  await assert.rejects(command.operation({
    client: { query: async (sql) => { assert.match(String(sql), /patient_profile_options/); return { rowCount: 0, rows: [] }; } },
    actor: { userId: '44444444-4444-4444-8444-444444444444', isManager: true },
    payload: { ...VALID_PAYLOAD, education: 'گزینهٔ نامعتبر' },
  }), (error) => error.code === 'INVALID_EDUCATION');
});

test('patient create allocates the next file number transactionally and returns no national ID', async () => {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  const command = registry.get('patient.profile.create');
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ sql: normalized, values });
      if (normalized.startsWith('SELECT time_zone FROM dr.clinic_instance')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (normalized.startsWith('INSERT INTO dr.business_number_counters')) {
        return { rowCount: 1, rows: [] };
      }
      if (normalized.startsWith('UPDATE dr.business_number_counters')) {
        return { rowCount: 1, rows: [{ file_number: '12' }] };
      }
      if (normalized.startsWith('INSERT INTO dr.patients')) {
        return {
          rowCount: 1,
          rows: [{
            patient_id: values[0],
            file_number: values[1],
            registration_date_jalali: values[20],
            first_name: values[3],
            last_name: values[4],
          }],
        };
      }
      throw new Error('Unexpected patient-command SQL: ' + normalized);
    },
  };
  const result = await command.operation({ client, payload: VALID_PAYLOAD });
  assert.equal(result.fileNumber, '12');
  assert.equal(result.firstName, 'نرگس');
  assert.equal(result.lastName, 'رضایی');
  assert.equal(typeof result.entityId, 'string');
  assert.match(result.registrationDateJalali, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(Object.hasOwn(result, 'nationalId'), false);
  assert.equal(calls.length, 4);
  assert.ok(calls[2].sql.includes("WHERE counter_key = 'patient_file_number'"));
  assert.ok(calls[2].sql.includes('next_value < 9223372036854775807'));
  assert.ok(calls[2].sql.includes('RETURNING (next_value - 1)::text'));
  assert.ok(calls[3].sql.includes('INSERT INTO dr.patients'));
  assert.equal(calls[3].values[1], '12');
  assert.equal(calls[3].values[2], '1234567890');
});

test('duplicate national ID becomes a conflict and preserves transaction rollback ownership', async () => {
  const registry = createCoreCommandRegistry();
  const command = registry.get('patient.profile.create');
  const client = {
    async query(sql) {
      if (String(sql).startsWith('SELECT time_zone')) {
        return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      }
      if (String(sql).startsWith('INSERT INTO dr.business_number_counters')) {
        return { rowCount: 1, rows: [] };
      }
      if (String(sql).startsWith('UPDATE dr.business_number_counters')) {
        return { rowCount: 1, rows: [{ file_number: '9' }] };
      }
      if (String(sql).startsWith('INSERT INTO dr.patients')) {
        const error = new Error('duplicate key');
        error.code = '23505';
        error.constraint = 'patients_national_id_unique';
        throw error;
      }
      throw new Error('Unexpected SQL');
    },
  };
  await assert.rejects(
    () => command.operation({ client, payload: VALID_PAYLOAD }),
    (error) => error instanceof CommandAuthorizationError
      && error.code === 'PATIENT_NATIONAL_ID_EXISTS'
      && error.status === 409,
  );
});

test('patient create cannot assign a patient to a doctor outside the actor resource scope', async () => {
  const registry = createCoreCommandRegistry();
  const command = registry.get('patient.profile.create');
  const doctorId = '33333333-3333-4333-8333-333333333333';
  let scopeCalls = 0;
  const client = {
    async query(sql) {
      scopeCalls += 1;
      assert.match(String(sql), /user_doctor_scope_grants/);
      return { rowCount: 1, rows: [{ allowed: false }] };
    },
  };
  await assert.rejects(
    () => command.operation({
      client,
      actor: { userId: '44444444-4444-4444-8444-444444444444', isManager: false },
      payload: { ...VALID_PAYLOAD, primaryDoctorId: doctorId },
    }),
    (error) => error.code === 'RESOURCE_SCOPE_DENIED' && error.status === 403,
  );
  assert.equal(scopeCalls, 1);
});

test('Manager can create a patient linked to any active doctor without a resource grant row', async () => {
  const registry = new Map();
  registerPatientProfileCreateCommand(registry);
  const command = registry.get('patient.profile.create');
  const doctorId = '33333333-3333-4333-8333-333333333333';
  const calls = [];
  const client = {
    async query(sql, values = []) {
      const normalized = String(sql).replace(/\s+/g, ' ').trim();
      calls.push({ sql: normalized, values });
      if (normalized.startsWith('SELECT time_zone FROM dr.clinic_instance')) return { rowCount: 1, rows: [{ time_zone: 'Asia/Tehran' }] };
      if (normalized.startsWith('INSERT INTO dr.business_number_counters')) return { rowCount: 1, rows: [] };
      if (normalized.startsWith('UPDATE dr.business_number_counters')) return { rowCount: 1, rows: [{ file_number: '13' }] };
      if (normalized.startsWith('INSERT INTO dr.patients')) return { rowCount: 1, rows: [{
        patient_id: values[0], file_number: values[1], registration_date_jalali: values[19],
        first_name: values[3], last_name: values[4],
      }] };
      throw new Error('Unexpected patient-command SQL: ' + normalized);
    },
  };
  const result = await command.operation({
    client, actor: { userId: '11111111-1111-4111-8111-111111111111', isManager: true },
    payload: { ...VALID_PAYLOAD, primaryDoctorId: doctorId },
  });
  assert.equal(result.fileNumber, '13');
  assert.equal(calls.length, 4, 'Manager bypass should not read scope grants');
  assert.equal(calls[3].values[18], doctorId);
});
