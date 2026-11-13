import test from 'node:test';
import assert from 'node:assert/strict';
import { Appointment } from '../types';
import { canTransitionAppointmentStatus, findAppointmentConflict, matchesAppointmentStatusFilter, prepareAppointmentCancellation, validateAppointmentSlot } from './appointmentConflict';

function appointment(overrides: Partial<Appointment> = {}): Appointment {
  return {
    id: 'apt-1', fileNumber: 1, patientName: 'بیمار اول', patientPhone: '', doctorId: 'doctor-1', doctorName: 'دکتر',
    dateJalali: '1405/08/18', time: '09:00', durationMinutes: 30, reason: '', status: 'registered', followUp: '',
    createdBy: 'منشی', createdAtJalali: '1405/08/18', ...overrides,
  };
}

test('detects overlapping appointment durations, not only identical start times', () => {
  const existing = appointment({ durationMinutes: 60 });
  assert.equal(findAppointmentConflict([existing], { doctorId: 'doctor-1', dateJalali: '1405/08/18', time: '09:30', durationMinutes: 30 })?.id, existing.id);
});

test('allows adjacent slots and appointments with another doctor or date', () => {
  const existing = appointment({ durationMinutes: 30 });
  assert.equal(findAppointmentConflict([existing], { doctorId: 'doctor-1', dateJalali: '1405/08/18', time: '09:30', durationMinutes: 30 }), undefined);
  assert.equal(findAppointmentConflict([existing], { doctorId: 'doctor-2', dateJalali: '1405/08/18', time: '09:00', durationMinutes: 30 }), undefined);
  assert.equal(findAppointmentConflict([existing], { doctorId: 'doctor-1', dateJalali: '1405/08/19', time: '09:00', durationMinutes: 30 }), undefined);
});

test('normalizes Persian digits and ignores cancelled or edited appointment itself', () => {
  const existing = appointment({ dateJalali: '۱۴۰۵/۰۸/۱۸', time: '۰۹:۰۰' });
  assert.equal(findAppointmentConflict([existing], { doctorId: 'doctor-1', dateJalali: '1405/08/18', time: '09:15', durationMinutes: 30 })?.id, existing.id);
  assert.equal(findAppointmentConflict([existing], { doctorId: 'doctor-1', dateJalali: '1405/08/18', time: '09:15', durationMinutes: 30 }, existing.id), undefined);
  assert.equal(findAppointmentConflict([{ ...existing, status: 'cancelled' }], { doctorId: 'doctor-1', dateJalali: '1405/08/18', time: '09:15', durationMinutes: 30 }), undefined);
});

test('validates persisted Jalali dates, time ranges and durations', () => {
  assert.equal(validateAppointmentSlot({ dateJalali: '۱۴۰۵/۰۸/۲۰', time: '۰۹:۰۰', durationMinutes: 30 }), null);
  assert.equal(validateAppointmentSlot({ dateJalali: '۱۴۰۵/۰۸/۲۰', time: '۰۹:۰۰', durationMinutes: 1 }), null);
  assert.ok(validateAppointmentSlot({ dateJalali: '۱۴۰۵/۱۲/۳۰', time: '۰۹:۰۰', durationMinutes: 30 }));
  assert.ok(validateAppointmentSlot({ dateJalali: '۱۴۰۵/۰۸/۲۰', time: '۲۳:۵۰', durationMinutes: 30 }));
  assert.ok(validateAppointmentSlot({ dateJalali: '۱۴۰۵/۰۸/۲۰', time: '۲۵:۰۰', durationMinutes: 30 }));
  assert.ok(validateAppointmentSlot({ dateJalali: '۱۴۰۵/۰۸/۲۰', time: '۰۹:۰۰', durationMinutes: 0 }));
});

test('appointment status transitions move forward and keep terminal states closed', () => {
  assert.equal(canTransitionAppointmentStatus('registered', 'waiting'), true);
  assert.equal(canTransitionAppointmentStatus('registered', 'visiting'), true);
  assert.equal(canTransitionAppointmentStatus('waiting', 'done'), true);
  assert.equal(canTransitionAppointmentStatus('visiting', 'done'), true);
  assert.equal(canTransitionAppointmentStatus('registered', 'cancelled'), false);
  assert.equal(canTransitionAppointmentStatus('waiting', 'cancelled'), false);
  assert.equal(canTransitionAppointmentStatus('done', 'registered'), false);
  assert.equal(canTransitionAppointmentStatus('cancelled', 'registered'), false);
  assert.equal(canTransitionAppointmentStatus('registered', 'visiting'), true);
});


test('prevents overlapping appointments for the same patient across different doctors', () => {
  const existing = appointment({ doctorId: 'doctor-1', fileNumber: 1001, durationMinutes: 45 });
  const samePatient = findAppointmentConflict([existing], {
    doctorId: 'doctor-2', fileNumber: 1001, dateJalali: '1405/08/18', time: '09:30', durationMinutes: 30,
  });
  assert.equal(samePatient?.id, existing.id);
  assert.equal(findAppointmentConflict([existing], {
    doctorId: 'doctor-2', fileNumber: 1002, dateJalali: '1405/08/18', time: '09:00', durationMinutes: 30,
  }), undefined);
  assert.equal(findAppointmentConflict([existing], {
    doctorId: 'doctor-1', fileNumber: 1002, dateJalali: '1405/08/18', time: '09:00', durationMinutes: 30,
  })?.id, existing.id);
});

test('hides cancelled appointments from the active list but keeps them explicitly filterable', () => {
  assert.equal(matchesAppointmentStatusFilter('registered', ''), true);
  assert.equal(matchesAppointmentStatusFilter('visiting', ''), true);
  assert.equal(matchesAppointmentStatusFilter('done', ''), false);
  assert.equal(matchesAppointmentStatusFilter('cancelled', ''), false);
  assert.equal(matchesAppointmentStatusFilter('done', 'all'), true);
  assert.equal(matchesAppointmentStatusFilter('cancelled', 'all'), true);
  assert.equal(matchesAppointmentStatusFilter('done', 'done'), true);
  assert.equal(matchesAppointmentStatusFilter('cancelled', 'cancelled'), true);
  assert.equal(matchesAppointmentStatusFilter('registered', 'cancelled'), false);
});


test('cancellation requires a non-empty reason and preserves a bounded audit reason', () => {
  const existing = appointment();
  assert.deepEqual(prepareAppointmentCancellation([existing], existing.id, '   '), {
    success: false, code: 'invalid-reason',
  });
  const result = prepareAppointmentCancellation([existing], existing.id, '  درخواست بیمار  ');
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.reason, 'درخواست بیمار');
    assert.equal(result.appointment.status, 'cancelled');
    assert.equal(result.appointment.cancelReason, 'درخواست بیمار');
    assert.equal(existing.status, 'registered', 'cancellation must not mutate the original record');
    assert.equal('cancelReason' in existing, false);
  }
  const longReason = prepareAppointmentCancellation([existing], existing.id, 'x'.repeat(700));
  assert.equal(longReason.success, true);
  if (longReason.success) assert.equal(longReason.reason.length, 500);
});

test('completed, already cancelled, and unknown appointments cannot be cancelled', () => {
  const existing = appointment();
  assert.deepEqual(prepareAppointmentCancellation([], existing.id, 'درخواست بیمار'), {
    success: false, code: 'not-cancellable',
  });
  assert.deepEqual(prepareAppointmentCancellation([{ ...existing, status: 'done' }], existing.id, 'درخواست بیمار'), {
    success: false, code: 'not-cancellable',
  });
  assert.deepEqual(prepareAppointmentCancellation([{ ...existing, status: 'cancelled' }], existing.id, 'درخواست بیمار'), {
    success: false, code: 'not-cancellable',
  });
});
