import test from 'node:test';
import assert from 'node:assert/strict';
import { Appointment } from '../types';
import { canTransitionAppointmentStatus, findAppointmentConflict, validateAppointmentSlot } from './appointmentConflict';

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
  assert.equal(canTransitionAppointmentStatus('done', 'registered'), false);
  assert.equal(canTransitionAppointmentStatus('cancelled', 'registered'), false);
  assert.equal(canTransitionAppointmentStatus('registered', 'visiting'), true);
});
