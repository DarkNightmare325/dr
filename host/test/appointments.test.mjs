import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAppointmentCreatePayload,
  normalizeAppointmentEditPayload,
  registerAppointmentCommands,
} from '../src/commands/appointments.mjs';

const doctorId = '11111111-1111-4111-8111-111111111111';
const appointmentId = '22222222-2222-4222-8222-222222222222';


const patientId = '33333333-3333-4333-8333-333333333333';
const otherAppointmentId = '44444444-4444-4444-8444-444444444444';
const manager = {
  userId: '55555555-5555-4555-8555-555555555555',
  displayName: 'مدیر مطب',
  isManager: true,
};

function appointmentCommand(id) {
  const commands = registerAppointmentCommands(new Map(), { assertWorkdaysOpenOrFuture: async () => {} });
  const command = commands.get(id);
  assert.ok(command, 'expected registered appointment command');
  return command;
}

test('appointment create locks patient and doctor slots and rejects a cross-doctor patient overlap', async () => {
  const calls = [];
  const locks = [];
  const client = {
    async query(sql, params = []) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.patients') && statement.includes('FOR SHARE')) {
        return { rowCount: 1, rows: [{ id: patientId }] };
      }
      if (statement.includes('FROM dr.appointment_schedule_policy')) {
        return { rowCount: 1, rows: [{ is_open: true }] };
      }
      if (statement.includes('FROM dr.appointment_schedule_exceptions')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('FROM dr.appointment_weekly_hours')) {
        return { rowCount: 1, rows: [{ opens_at: '00:00:00', closes_at: '23:59:00' }] };
      }
      if (statement.includes('pg_advisory_xact_lock')) {
        locks.push(params[0]);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('FROM dr.staff_members')) {
        return { rowCount: 1, rows: [{ id: doctorId }] };
      }
      if (statement.includes('WHERE doctor_staff_id = $1::uuid')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('WHERE patient_id = $1::uuid')) {
        return { rowCount: 1, rows: [{ id: otherAppointmentId }] };
      }
      throw new Error('Unexpected SQL in appointment create test: ' + statement);
    },
  };

  await assert.rejects(
    () => appointmentCommand('appointment.create').operation({
      client,
      actor: manager,
      payload: {
        patientId,
        doctorStaffId: doctorId,
        appointmentDateJalali: '1405-01-01',
        startTimeLocal: '09:30',
        durationMinutes: 30,
      },
    }),
    (error) => error.code === 'PATIENT_APPOINTMENT_TIME_CONFLICT' && error.status === 409,
  );

  const resourceLocks = locks.filter((key) => key.startsWith('dr.appointment.doctor:') || key.startsWith('dr.appointment.patient:'));
  assert.equal(resourceLocks.length, 2);
  assert.deepEqual(resourceLocks, [...resourceLocks].sort());
  assert.ok(locks.includes('dr.appointment.schedule.policy'));
  const patientConflict = calls.find((call) => call.statement.includes('WHERE patient_id = $1::uuid'));
  assert.ok(patientConflict, 'expected a patient-wide overlap query');
  assert.match(patientConflict.statement, /appointment_date_gregorian/);
  assert.doesNotMatch(patientConflict.statement, /doctor_staff_id/);
  assert.deepEqual(patientConflict.params.slice(0, 4), [
    patientId, '2026-03-21', '09:30:00', 30,
  ]);
  assert.equal(calls.some((call) => call.statement.includes('INSERT INTO dr.appointments')), false);
});

test('linking a prospect to a patient rechecks the patient schedule before changing the link', async () => {
  const calls = [];
  const locks = [];
  const client = {
    async query(sql, params = []) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.appointments') && statement.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [{
            patient_id: null,
            doctor_staff_id: doctorId,
            date_jalali: '1405-01-01',
            date_gregorian: '2026-03-21',
            start_time: '09:30:00',
            duration_minutes: 30,
            status: 'scheduled',
            archived_at_utc: null,
          }],
        };
      }
      if (statement.includes('FROM dr.patients') && statement.includes('FOR SHARE')) {
        return { rowCount: 1, rows: [{ id: patientId }] };
      }
      if (statement.includes('pg_advisory_xact_lock')) {
        locks.push(params[0]);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('FROM dr.staff_members')) {
        return { rowCount: 1, rows: [{ id: doctorId }] };
      }
      if (statement.includes('WHERE doctor_staff_id = $1::uuid')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('WHERE patient_id = $1::uuid')) {
        return { rowCount: 1, rows: [{ id: otherAppointmentId }] };
      }
      throw new Error('Unexpected SQL in patient-link test: ' + statement);
    },
  };

  await assert.rejects(
    () => appointmentCommand('appointment.patient_link').operation({
      client,
      actor: manager,
      payload: { appointmentId, patientId },
    }),
    (error) => error.code === 'PATIENT_APPOINTMENT_TIME_CONFLICT' && error.status === 409,
  );

  assert.equal(locks.length, 2);
  assert.deepEqual(locks, [...locks].sort());
  assert.equal(calls.some((call) => call.statement.startsWith('UPDATE dr.appointments SET patient_id')), false);
});



test('prospect booking locks only the doctor resource and persists without a patient lookup', async () => {
  const calls = [];
  const locks = [];
  const createdId = '77777777-7777-4777-8777-777777777777';
  const client = {
    async query(sql, params = []) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.appointment_schedule_policy')) {
        return { rowCount: 1, rows: [{ is_open: true }] };
      }
      if (statement.includes('FROM dr.appointment_schedule_exceptions')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('FROM dr.appointment_weekly_hours')) {
        return { rowCount: 1, rows: [{ opens_at: '00:00:00', closes_at: '23:59:00' }] };
      }
      if (statement.includes('pg_advisory_xact_lock')) {
        locks.push(params[0]);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('FROM dr.staff_members')) {
        return { rowCount: 1, rows: [{ id: doctorId }] };
      }
      if (statement.includes('WHERE doctor_staff_id = $1::uuid')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('INSERT INTO dr.appointments')) {
        return { rowCount: 1, rows: [{ id: createdId }] };
      }
      if (statement.includes('INSERT INTO dr.appointment_events')) {
        return { rowCount: 1, rows: [] };
      }
      throw new Error('Unexpected SQL in prospect booking test: ' + statement);
    },
  };

  const result = await appointmentCommand('appointment.create').operation({
    client,
    actor: manager,
    payload: {
      prospectName: 'مراجع بدون پرونده',
      doctorStaffId: doctorId,
      appointmentDateJalali: '1405-01-01',
      startTimeLocal: '09:30',
      durationMinutes: 30,
    },
  });

  assert.equal(result.entityId, createdId);
  const resourceLocks = locks.filter((key) => key.startsWith('dr.appointment.doctor:') || key.startsWith('dr.appointment.patient:'));
  assert.deepEqual(resourceLocks, ['dr.appointment.doctor:' + doctorId]);
  assert.ok(locks.includes('dr.appointment.schedule.policy'));
  assert.equal(calls.some((call) => call.statement.includes('WHERE patient_id = $1::uuid')), false);
});

test('rescheduling a linked patient checks patient-wide conflicts after changing doctor', async () => {
  const calls = [];
  const locks = [];
  const nextDoctorId = '66666666-6666-4666-8666-666666666666';
  const client = {
    async query(sql, params = []) {
      const statement = String(sql);
      calls.push({ statement, params });
      if (statement.includes('FROM dr.appointments') && statement.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [{
            id: appointmentId,
            patient_id: patientId,
            doctor_staff_id: doctorId,
            date_jalali: '1405-01-01',
            date_gregorian: '2026-03-21',
            start_time: '09:30:00',
            duration_minutes: 30,
            status: 'scheduled',
            archived_at_utc: null,
            prospect_name_snapshot: null,
            prospect_phone_snapshot: null,
            follow_up_text: null,
            reason: null,
            estimated_amount_rial: null,
          }],
        };
      }
      if (statement.includes('FROM dr.appointment_schedule_policy')) {
        return { rowCount: 1, rows: [{ is_open: true }] };
      }
      if (statement.includes('FROM dr.appointment_schedule_exceptions')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('FROM dr.appointment_weekly_hours')) {
        return { rowCount: 1, rows: [{ opens_at: '00:00:00', closes_at: '23:59:00' }] };
      }
      if (statement.includes('pg_advisory_xact_lock')) {
        locks.push(params[0]);
        return { rowCount: 1, rows: [] };
      }
      if (statement.includes('FROM dr.staff_members')) {
        return { rowCount: 1, rows: [{ id: nextDoctorId }] };
      }
      if (statement.includes('WHERE doctor_staff_id = $1::uuid')) {
        return { rowCount: 0, rows: [] };
      }
      if (statement.includes('WHERE patient_id = $1::uuid')) {
        return { rowCount: 1, rows: [{ id: otherAppointmentId }] };
      }
      throw new Error('Unexpected SQL in appointment edit test: ' + statement);
    },
  };

  await assert.rejects(
    () => appointmentCommand('appointment.edit').operation({
      client,
      actor: manager,
      payload: { appointmentId, doctorStaffId: nextDoctorId },
    }),
    (error) => error.code === 'PATIENT_APPOINTMENT_TIME_CONFLICT' && error.status === 409,
  );

  const resourceLocks = locks.filter((key) => key.startsWith('dr.appointment.doctor:') || key.startsWith('dr.appointment.patient:'));
  assert.equal(resourceLocks.length, 2);
  assert.deepEqual(resourceLocks, [...resourceLocks].sort());
  assert.ok(locks.includes('dr.appointment.schedule.policy'));
  const patientConflict = calls.find((call) => call.statement.includes('WHERE patient_id = $1::uuid'));
  assert.ok(patientConflict);
  assert.equal(patientConflict.params[0], patientId);
  assert.equal(calls.some((call) => call.statement.startsWith('UPDATE dr.appointments SET')), false);
});

test('appointment creation accepts a Jalali date and derives Gregorian storage internally', () => {
  const value = normalizeAppointmentCreatePayload({
    prospectName: 'مراجع جدید',
    prospectPhone: '09120000000',
    doctorStaffId: doctorId,
    appointmentDateJalali: '۱۴۰۵/۰۱/۰۱',
    startTimeLocal: '09:30',
    durationMinutes: 30,
    estimatedAmountRial: '1250000',
  });
  assert.equal(value.appointmentDateJalali, '1405-01-01');
  assert.equal(value.appointmentDateGregorian, '2026-03-21');
  assert.equal(value.startTimeLocal, '09:30:00');
  assert.equal(value.estimatedAmountRial, '1250000');
});

test('appointment creation requires either an existing patient or a prospect name', () => {
  assert.throws(() => normalizeAppointmentCreatePayload({
    doctorStaffId: doctorId,
    appointmentDateJalali: '1405-01-01',
    startTimeLocal: '09:30',
    durationMinutes: 30,
  }), { code: 'INVALID_PROSPECT_NAME' });
  assert.throws(() => normalizeAppointmentCreatePayload({
    patientId: appointmentId,
    prospectName: 'نباید همزمان باشد',
    doctorStaffId: doctorId,
    appointmentDateJalali: '1405-01-01',
    startTimeLocal: '09:30',
    durationMinutes: 30,
  }), { code: 'PATIENT_AND_PROSPECT_CANNOT_BE_SET_TOGETHER' });
});

test('appointment creation rejects invalid dates, times, durations and unsafe Rial values', () => {
  const base = {
    prospectName: 'مراجع',
    doctorStaffId: doctorId,
    appointmentDateJalali: '1405-01-01',
    startTimeLocal: '09:30',
    durationMinutes: 30,
  };
  assert.throws(() => normalizeAppointmentCreatePayload({ ...base, appointmentDateJalali: '1405-12-30' }), {
    code: 'INVALID_APPOINTMENT_DATE',
  });
  assert.throws(() => normalizeAppointmentCreatePayload({ ...base, startTimeLocal: '25:00' }), {
    code: 'INVALID_APPOINTMENT_TIME',
  });
  assert.throws(() => normalizeAppointmentCreatePayload({ ...base, durationMinutes: 2 }), {
    code: 'INVALID_APPOINTMENT_DURATION',
  });
  assert.throws(() => normalizeAppointmentCreatePayload({ ...base, estimatedAmountRial: '9223372036854775808' }), {
    code: 'INVALID_ESTIMATED_AMOUNT_RIAL',
  });
});

test('appointment edit derives both calendar values and accepts inline status/follow-up updates', () => {
  const result = normalizeAppointmentEditPayload({
    appointmentId,
    appointmentDateJalali: '1405-01-02',
    status: 'confirmed',
    followUpText: 'تماس برای تأیید',
  });
  assert.equal(result.appointmentId, appointmentId);
  assert.equal(result.changes.appointment_date_jalali, '1405-01-02');
  assert.equal(result.changes.appointment_date_gregorian, '2026-03-22');
  assert.equal(result.changes.status, 'confirmed');
  assert.equal(result.changes.follow_up_text, 'تماس برای تأیید');
});

test('appointment edit rejects direct cancellation and empty changes', () => {
  assert.throws(() => normalizeAppointmentEditPayload({
    appointmentId, status: 'cancelled',
  }), { code: 'INVALID_APPOINTMENT_STATUS' });
  assert.throws(() => normalizeAppointmentEditPayload({ appointmentId }), {
    code: 'EMPTY_APPOINTMENT_UPDATE',
  });
});


test('appointment create checks its Jalali business date before other writes', async () => {
  const dates = [];
  const guardError = new Error('GUARD_REACHED');
  const command = registerAppointmentCommands(new Map(), {
    assertWorkdaysOpenOrFuture: async (_client, options) => {
      dates.push(options.datesJalali);
      throw guardError;
    },
  }).get('appointment.create');
  await assert.rejects(command.operation({
    client: { query: async () => { throw new Error('No SQL should run after the guard rejects.'); } },
    actor: manager,
    payload: {
      patientId: null,
      prospectName: 'مراجع آزمایشی',
      prospectPhone: '09120000000',
      doctorStaffId: doctorId,
      appointmentDateJalali: '1405-01-02',
      startTimeLocal: '09:30',
      durationMinutes: 30,
    },
  }), guardError);
  assert.deepEqual(dates, [['1405-01-02']]);
});


test('appointment rescheduling guards both the original and selected Jalali dates', async () => {
  const dates = [];
  const guardError = new Error('GUARD_REACHED');
  const command = registerAppointmentCommands(new Map(), {
    assertWorkdaysOpenOrFuture: async (_client, options) => {
      dates.push(options.datesJalali);
      throw guardError;
    },
  }).get('appointment.edit');
  await assert.rejects(command.operation({
    client: { query: async (sql) => {
      if (String(sql).includes('FROM dr.appointments WHERE id')) {
        return { rowCount: 1, rows: [{
          id: appointmentId, patient_id: null, doctor_staff_id: doctorId,
          date_jalali: '1405-01-01', date_gregorian: '2026-03-21',
          start_time: '09:30:00', duration_minutes: 30, status: 'scheduled',
          archived_at_utc: null, prospect_name_snapshot: 'مراجع', prospect_phone_snapshot: '09120000000',
          follow_up_text: null, reason: null, estimated_amount_rial: null,
        }] };
      }
      throw new Error('Unexpected SQL before workday guard: ' + sql);
    } },
    actor: manager,
    payload: { appointmentId, appointmentDateJalali: '1405-01-02' },
  }), guardError);
  assert.deepEqual(dates, [['1405-01-01', '1405-01-02']]);
});
