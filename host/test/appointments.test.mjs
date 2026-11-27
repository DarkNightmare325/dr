import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAppointmentCreatePayload,
  normalizeAppointmentEditPayload,
} from '../src/commands/appointments.mjs';

const doctorId = '11111111-1111-4111-8111-111111111111';
const appointmentId = '22222222-2222-4222-8222-222222222222';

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
