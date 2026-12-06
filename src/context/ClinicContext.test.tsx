import test from 'node:test';
import assert from 'node:assert/strict';
import { canUpdateOwnToothNumberDisplay, normalizeAndValidateStaffRecord, updateToothNumberDisplayForUserList } from './ClinicContext';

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


test('tooth-number preference updates the renderer user projection for packaged sessions', () => {
  const users = [
    { id: 'manager-1', toothNumberDisplay: 'fdi' },
    { id: 'receptionist-1', toothNumberDisplay: 'fdi' },
  ] as any;
  const updated = updateToothNumberDisplayForUserList(users, 'receptionist-1', 'palmer');
  assert.equal(updated.find((user: any) => user.id === 'receptionist-1')?.toothNumberDisplay, 'palmer');
  assert.equal(updated.find((user: any) => user.id === 'manager-1')?.toothNumberDisplay, 'fdi');
  assert.equal(users[1].toothNumberDisplay, 'fdi', 'the original snapshot remains immutable');
});

test('packaged receptionist can change own tooth notation without users-directory permission', () => {
  const receptionist = { id: 'receptionist-1', role: 'receptionist' } as any;
  assert.equal(canUpdateOwnToothNumberDisplay(receptionist, [], true), true);
  assert.equal(canUpdateOwnToothNumberDisplay(receptionist, [], false), false);
  assert.equal(canUpdateOwnToothNumberDisplay(null, [], true), false);
});
