import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAndValidateStaffRecord } from './ClinicContext';

test('insurance_manager is accepted by staff registration validation', () => {
  const result = normalizeAndValidateStaffRecord({
    fullName: 'Insurance Manager',
    nationalId: '1234567891',
    phone: '09120000000',
    role: 'insurance_manager',
    payModel: 'fixed',
    baseRate: 0,
    status: 'active',
    startDateJalali: '1405/08/29',
  }, []);
  assert.ok(result);
  assert.equal(result.role, 'insurance_manager');
  assert.equal(result.fullName, 'Insurance Manager');
});

test('existing supported staff roles remain accepted after adding insurance_manager', () => {
  for (const role of ['doctor', 'assistant', 'receptionist', 'accountant', 'manager', 'tech_admin'] as const) {
    const result = normalizeAndValidateStaffRecord({
      fullName: 'Legacy Role',
      nationalId: '1234567891',
      phone: '09120000000',
      role,
      payModel: 'fixed',
      baseRate: 0,
      status: 'active',
      startDateJalali: '1405/08/29',
    }, []);
    assert.ok(result, `role ${role} should remain accepted`);
  }
});

test('patient search permission can search and receive directory projections without opening patient records', () => {
  const patient = {
    id: 'search-only-patient', fileNumber: 41, nationalId: '0012345678',
    firstName: 'آزمایشی', lastName: 'جستجو', gender: 'زن', mobile: '09120000000',
    primaryDoctorId: 'doc-1', primaryDoctorName: 'پزشک', isActive: true,
  } as unknown as Patient;
  const user = { role: 'assistant', permissions: ['access_patients_page', 'view_patients', 'view_patient_search'] } as User;
  const projected = redactPatientForPermission(user, patient);
  assert.equal(projected.firstName, 'آزمایشی');
  assert.equal(projected.nationalId, '');
});
