import test from 'node:test';
import assert from 'node:assert/strict';
import { registerAppointmentScheduleQuery } from '../src/queries/appointments.mjs';

const doctorId = '11111111-1111-4111-8111-111111111111';
const appointmentId = '22222222-2222-4222-8222-222222222222';

function queryDefinition() {
  const registry = new Map();
  registerAppointmentScheduleQuery(registry);
  return registry.get('appointment.schedule.view');
}

const weeklyPolicyRows = Array.from({ length: 7 }, (_, weekday) => ({
  weekday,
  is_open: true,
  opens_at: '09:00:00',
  closes_at: '17:00:00',
}));

function managerQueryClient({ appointmentRows = [], onAppointmentQuery = () => {} } = {}) {
  return {
    async query(sql, params) {
      const statement = String(sql);
      if (statement.includes('FROM dr.appointments a')) {
        onAppointmentQuery(params);
        return { rows: appointmentRows };
      }
      if (statement.includes('FROM dr.appointment_schedule_policy p')) {
        return { rows: weeklyPolicyRows };
      }
      if (statement.includes('FROM (SELECT id, exception_date_jalali')) {
        return { rows: [] };
      }
      throw new Error('Unexpected appointment query test SQL: ' + statement);
    },
  };
}


test('appointment schedule accepts Jalali date filters and returns only Jalali dates', async () => {
  const definition = queryDefinition();
  let parameters;
  const result = await definition.query({
    client: managerQueryClient({
      onAppointmentQuery: (params) => { parameters = params; },
      appointmentRows: [{
        appointment_id: appointmentId,
        patient_id: null,
        prospect_name_snapshot: 'مراجع',
        prospect_phone_snapshot: null,
        doctor_staff_id: doctorId,
        doctor_name: 'دکتر',
        appointment_date_jalali: '1405-01-01',
        appointment_date_gregorian: '2026-03-21',
        cursor_time: '09:30:00',
        start_time_local: '09:30:00',
        duration_minutes: 30,
        status: 'scheduled',
        follow_up_text: null,
        reason: null,
        estimated_amount_rial: null,
        cancellation_reason: null,
        archived_at_utc: null,
        creator_label_snapshot: 'پذیرش',
        patient_name: null,
        patient_file_number: null,
      }],
    }),
    criteria: { fromDateJalali: '۱۴۰۵/۰۱/۰۱', toDateJalali: '1405-01-01' },
    actor: { isManager: true, userId: doctorId },
    page: { limit: 20, cursor: null },
  });
  assert.equal(parameters[0], '2026-03-21');
  assert.equal(parameters[1], '2026-03-21');
  assert.equal(result.items[0].appointmentDateJalali, '1405-01-01');
  assert.equal(Object.hasOwn(result.items[0], 'appointmentDateGregorian'), false);
  assert.equal(result.nextCursor, null);
  assert.equal(result.meta.schedulePolicy.configured, true);
  assert.equal(result.meta.schedulePolicy.days.length, 7);
});

test('appointment schedule rejects inverted and excessively wide Jalali ranges', async () => {
  const definition = queryDefinition();
  const client = { query: async () => ({ rows: [] }) };
  await assert.rejects(definition.query({
    client,
    criteria: { fromDateJalali: '1405-02-01', toDateJalali: '1405-01-01' },
    page: { limit: 20, cursor: null },
  }), { code: 'INVALID_APPOINTMENT_DATE_RANGE' });
  await assert.rejects(definition.query({
    client,
    criteria: { fromDateJalali: '1405-01-01', toDateJalali: '1405-04-01' },
    page: { limit: 20, cursor: null },
  }), { code: 'APPOINTMENT_DATE_RANGE_TOO_LARGE' });
});

test('appointment schedule emits a stable keyset cursor', async () => {
  const definition = queryDefinition();
  const row = {
    appointment_id: appointmentId,
    appointment_date_gregorian: '2026-03-21',
    cursor_time: '09:30:00',
    appointment_date_jalali: '1405-01-01',
    start_time_local: '09:30:00',
    duration_minutes: 30,
    status: 'scheduled',
    archived_at_utc: null,
    doctor_staff_id: doctorId,
    doctor_name: 'دکتر',
    patient_id: null,
    patient_name: null,
    patient_file_number: null,
    prospect_name_snapshot: 'مراجع',
    prospect_phone_snapshot: null,
    follow_up_text: null,
    reason: null,
    estimated_amount_rial: null,
    cancellation_reason: null,
    creator_label_snapshot: 'پذیرش',
  };
  const first = await definition.query({
    client: managerQueryClient({
      appointmentRows: [row, { ...row, appointment_id: '33333333-3333-4333-8333-333333333333' }],
    }),
    criteria: { fromDateJalali: '1405-01-01' },
    actor: { isManager: true, userId: doctorId },
    page: { limit: 1, cursor: null },
  });
  assert.equal(typeof first.nextCursor, 'string');
  let cursorParams;
  const second = await definition.query({
    client: managerQueryClient({ onAppointmentQuery: (params) => { cursorParams = params; } }),
    criteria: { fromDateJalali: '1405-01-01' },
    actor: { isManager: true, userId: doctorId },
    page: { limit: 1, cursor: first.nextCursor },
  });
  assert.equal(cursorParams[6], '2026-03-21');
  assert.equal(cursorParams[7], '09:30:00');
  assert.equal(cursorParams[8], appointmentId);
  assert.equal(second.items.length, 0);
});


test('appointment workday policy metadata and exception reasons are only returned to Managers', async () => {
  const definition = queryDefinition();
  const statements = [];
  const row = {
    appointment_id: appointmentId, patient_id: null, prospect_name_snapshot: 'مراجع',
    prospect_phone_snapshot: null, doctor_staff_id: doctorId, doctor_name: 'دکتر',
    appointment_date_jalali: '1405-01-01', appointment_date_gregorian: '2026-03-21',
    cursor_time: '09:30:00', start_time_local: '09:30:00', duration_minutes: 30,
    status: 'scheduled', follow_up_text: null, reason: null, estimated_amount_rial: null,
    cancellation_reason: null, archived_at_utc: null, creator_label_snapshot: 'پذیرش',
    patient_name: null, patient_file_number: null,
  };
  const result = await definition.query({
    client: { async query(sql) { statements.push(String(sql)); return { rows: [row] }; } },
    criteria: { fromDateJalali: '1405-01-01' },
    actor: { isManager: false, userId: doctorId },
    page: { limit: 20, cursor: null },
  });
  assert.equal(Object.hasOwn(result, 'meta'), false);
  assert.equal(statements.some((sql) => sql.includes('appointment_schedule_exceptions')), false);
  assert.equal(statements.some((sql) => sql.includes('appointment_schedule_policy')), false);
});
