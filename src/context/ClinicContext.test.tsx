import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOrganizationInstallmentDues, canSafelyApplyVisiblePatientBalanceDelta, isVisiblePatientBalanceAvailable, normalizeAndValidateStaffRecord, resolveReferralInsuranceUsage, settleTreatmentPersistenceWaiters } from './ClinicContext';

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


test('organization installment dues resolve each unique patient once across multiple plans', () => {
  let patientLookups = 0;
  const plans = ['plan-a', 'plan-b', 'plan-c'].map((id, index) => ({
    id,
    fileNumber: 44,
    status: 'active',
    installments: [{
      id: 'installment-' + index,
      status: 'pending',
      amount: 1000 + index,
      paidAmount: 0,
      dueDateJalali: '1405/09/05',
      installmentIndex: index + 1,
    }],
  })) as any;
  const rows = buildOrganizationInstallmentDues(plans, (fileNumber) => {
    patientLookups += 1;
    assert.equal(fileNumber, 44);
    return {
      id: 'patient-44',
      fileNumber: 44,
      firstName: 'Test',
      lastName: 'Patient',
      nationalId: '1234567891',
      mobile: '',
      phone: '',
      organizationName: 'Organization',
    } as any;
  }, true);
  assert.equal(patientLookups, 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].installmentCount, 3);
  assert.equal(rows[0].patientCount, 1);
});

test('SQLite-derived referral usage takes precedence over the truncated renderer cache', () => {
  assert.equal(resolveReferralInsuranceUsage(125000, 450000), 125000);
  assert.equal(resolveReferralInsuranceUsage(0, 450000), 0);
  assert.equal(resolveReferralInsuranceUsage(undefined, 450000), 450000);
  assert.equal(resolveReferralInsuranceUsage(-1, 450000), 450000);
  assert.equal(resolveReferralInsuranceUsage(Number.MAX_SAFE_INTEGER + 1, 450000), 450000);
});

test('treatment persistence waiters wait for the last queued update', () => {
  const waiters = new Map<string, Array<(persisted: boolean) => void>>();
  let resolved: boolean | null = null;
  waiters.set('treatment-1', [value => { resolved = value; }]);
  settleTreatmentPersistenceWaiters(waiters, ['treatment-1'], true, new Set(['treatment-1']));
  assert.equal(resolved, null);
  assert.equal(waiters.has('treatment-1'), true);
  settleTreatmentPersistenceWaiters(waiters, ['treatment-1'], true);
  assert.equal(resolved, true);
  assert.equal(waiters.has('treatment-1'), false);
});

test('treatment persistence waiters report rejected storage writes', () => {
  const waiters = new Map<string, Array<(persisted: boolean) => void>>();
  let resolved: boolean | null = null;
  waiters.set('treatment-2', [value => { resolved = value; }]);
  settleTreatmentPersistenceWaiters(waiters, ['treatment-2'], false);
  assert.equal(resolved, false);
  assert.equal(waiters.has('treatment-2'), false);
});

test('treatment creation can continue when the patient projection intentionally omits the balance', () => {
  assert.equal(isVisiblePatientBalanceAvailable(undefined), false);
  assert.equal(isVisiblePatientBalanceAvailable(null), false);
  assert.equal(isVisiblePatientBalanceAvailable(Number.NaN), false);
  assert.equal(isVisiblePatientBalanceAvailable(-1), true);
  assert.equal(isVisiblePatientBalanceAvailable(0), true);
  assert.equal(isVisiblePatientBalanceAvailable(125000), true);
});

test('redacted balances never block treatment creation but visible balances retain overflow checks', () => {
  assert.equal(canSafelyApplyVisiblePatientBalanceDelta(undefined, 1000), true);
  assert.equal(canSafelyApplyVisiblePatientBalanceDelta(null, 1000), true);
  assert.equal(canSafelyApplyVisiblePatientBalanceDelta(500, 1000), true);
  assert.equal(canSafelyApplyVisiblePatientBalanceDelta(-500, 1000), true);
  assert.equal(canSafelyApplyVisiblePatientBalanceDelta(Number.MAX_SAFE_INTEGER, 1), false);
});
