import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePatientNationalId, validatePatientRequiredFields } from './patientValidation';

const validId = '1234567891';
const patient = { id: 'patient-1', nationalId: validId };

test('requires every clinic-mandated patient identity and contact field', () => {
  const complete = {
    firstName: 'علی', lastName: 'نمونه', birthDateJalali: '۱۳۷۹/۰۵/۱۲', gender: 'مرد',
    phone: '02112345678', mobile: '09121234567', address: 'تهران، خیابان نمونه', primaryDoctorId: 'doctor-1',
  };
  assert.equal(validatePatientRequiredFields(complete), null);
  for (const [field, value] of Object.entries({
    firstName: '', lastName: '', birthDateJalali: '', gender: '', phone: '', mobile: '', address: '', primaryDoctorId: '',
  })) {
    assert.notEqual(validatePatientRequiredFields({ ...complete, [field]: value }), null, `${field} must be required`);
  }
  assert.notEqual(validatePatientRequiredFields({ ...complete, birthDateJalali: '۱۴۰۵/۱۲/۳۰' }), null, 'invalid Jalali date must be rejected');
  assert.notEqual(validatePatientRequiredFields({ ...complete, gender: 'نامعتبر' }), null, 'gender must be one of the supported values');
});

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

test('allows an unchanged national ID on edit without flagging its own record', () => {
  assert.equal(validatePatientNationalId(validId, {
    existingPatientId: patient.id,
    existingNationalId: validId,
    canViewNationalId: true,
    patients: [patient],
  }), null);
});

test('rejects a valid national ID already assigned to another patient', () => {
  assert.equal(validatePatientNationalId(validId, {
    existingPatientId: 'patient-1',
    existingNationalId: '9876543210',
    canViewNationalId: true,
    patients: [
      { id: 'patient-1', nationalId: '9876543210' },
      { id: 'patient-2', nationalId: validId },
    ],
  }), 'این کد ملی قبلاً برای بیمار دیگری ثبت شده است');
});
