import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePatientNationalId } from './patientValidation';

const validId = '1234567891';
const patient = { id: 'patient-1', nationalId: validId };

test('allows editing an existing patient when national ID is redacted by permission', () => {
  assert.equal(validatePatientNationalId('', {
    existingPatientId: patient.id,
    existingNationalId: '',
    canViewNationalId: false,
    patients: [{ id: patient.id, nationalId: '' }],
  }), null);
});

test('requires and validates national ID when creating a patient', () => {
  const options = { canViewNationalId: true, patients: [] };
  assert.equal(validatePatientNationalId('', options), 'کد ملی ۱۰ رقمی الزامی است');
  assert.equal(validatePatientNationalId('123', options), 'کد ملی باید دقیقاً ۱۰ رقم باشد');
  assert.equal(validatePatientNationalId('1234567890', options), 'کد ملی واردشده معتبر نیست');
  assert.equal(validatePatientNationalId(validId, options), null);
});

test('allows an unchanged national ID on edit and rejects another patient duplicate', () => {
  const options = {
    existingPatientId: patient.id,
    existingNationalId: validId,
    canViewNationalId: true,
    patients: [patient, { id: 'patient-2', nationalId: '1111111111' }],
  };
  assert.equal(validatePatientNationalId(validId, options), null);
  assert.equal(validatePatientNationalId('1111111111', options), 'کد ملی واردشده معتبر نیست');
});

test('does not treat the current patient as a duplicate', () => {
  assert.equal(validatePatientNationalId(validId, {
    existingPatientId: patient.id,
    existingNationalId: validId,
    canViewNationalId: true,
    patients: [patient],
  }), null);
});
