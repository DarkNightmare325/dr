import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrganizationInstallmentDues, normalizeAndValidateStaffRecord } from './ClinicContext';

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


test('organization installment dues do not query SQLite before clinic recovery enrollment completes', () => {
  let patientLookups = 0;
  const result = buildOrganizationInstallmentDues(
    [{
      id: 'plan-before-recovery',
      fileNumber: 1,
      status: 'active',
      installments: [{
        id: 'installment-before-recovery',
        status: 'pending',
        amount: 1000,
        paidAmount: 0,
        dueDateJalali: '1405/09/05',
        installmentIndex: 1,
      }],
    } as any],
    () => {
      patientLookups += 1;
      throw new Error('patient lookup must not run while recovery enrollment is pending');
    },
    false,
  );
  assert.deepEqual(result, []);
  assert.equal(patientLookups, 0);
});

test('organization installment dues query patients after the clinic recovery gate opens', () => {
  let patientLookups = 0;
  const result = buildOrganizationInstallmentDues(
    [{
      id: 'plan-after-recovery',
      fileNumber: 7,
      status: 'active',
      installments: [{
        id: 'installment-after-recovery',
        status: 'pending',
        amount: 1500,
        paidAmount: 500,
        dueDateJalali: '1405/09/05',
        installmentIndex: 1,
      }],
    } as any],
    (fileNumber) => {
      patientLookups += 1;
      assert.equal(fileNumber, 7);
      return {
        id: 'patient-7',
        fileNumber: 7,
        firstName: 'Test',
        lastName: 'Patient',
        nationalId: '1234567891',
        mobile: '',
        phone: '',
        organizationName: 'Organization',
      } as any;
    },
    true,
  );
  assert.equal(patientLookups, 1);
  assert.equal(result.length, 1);
  assert.equal(result[0].totalDue, 1000);
  assert.equal(result[0].patientCount, 1);
});
