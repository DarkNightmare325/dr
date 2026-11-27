import test from 'node:test';
import assert from 'node:assert/strict';
import { registerPayrollCommands } from '../src/commands/payroll.mjs';

const actor = { userId: '11111111-1111-4111-8111-111111111111', displayName: 'مدیر', isManager: true };
const statementId = '22222222-2222-4222-8222-222222222222';

function registry() {
  const map = new Map();
  registerPayrollCommands(map);
  return map;
}

test('canonical matrix payroll commands are registered alongside legacy operation IDs', async () => {
  const map = registry();
  for (const id of ['payroll.employee_payment.record','payroll.adjustment.create','staff.compensation.edit','shift.create','shift.attendance.change']) {
    assert.equal(map.get(id)?.permissionId, id);
    assert.ok(map.get(id));
    assert.equal(await map.get(id).assertScope({ actor: { isManager: true } }), true);
  assert.equal(await map.get(id).assertScope({ client: { query: async () => ({ rows: [{ allowed: true }] }) }, actor: { userId: actor.userId, isManager: false } }), true);
  }
});

test('payroll period creation normalizes Persian Jalali dates and stores Gregorian equivalents', async () => {
  const calls = [];
  const client = { query: async (sql, params) => { calls.push({ sql, params }); return { rowCount: 1, rows: [] }; } };
  const command = registry().get('payroll.period.create');
  const result = await command.operation({
    client, actor,
    payload: { periodKey: '1405-01', startDateJalali: '۱۴۰۵/۰۱/۰۱', endDateJalali: '1405-01-31' },
  });
  assert.equal(result.periodKey, '1405-01');
  assert.equal(result.status, 'draft');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].params[2], '1405-01-01');
  assert.equal(calls[0].params[3], '1405-01-31');
  assert.equal(calls[0].params[4], '2026-03-21');
  assert.equal(calls[0].params[5], '2026-04-20');
});

test('payroll period creation rejects mismatched month and invalid Jalali date', async () => {
  const command = registry().get('payroll.period.create');
  const client = { query: async () => ({ rowCount: 1, rows: [] }) };
  await assert.rejects(command.operation({
    client, actor,
    payload: { periodKey: '1405-02', startDateJalali: '1405-01-01', endDateJalali: '1405-01-31' },
  }), { code: 'PAYROLL_PERIOD_DATE_MISMATCH' });
  await assert.rejects(command.operation({
    client, actor,
    payload: { periodKey: '1405-12', startDateJalali: '1405-12-30', endDateJalali: '1405-12-30' },
  }), { code: 'INVALID_PAYROLL_PERIOD_START' });
});

test('employee payroll payment records a partial payment and returns the remaining Rial balance', async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM dr.payroll_statements s')) return {
        rowCount: 1, rows: [{
          id: statementId, staff_id: actor.userId, staff_name_snapshot: 'کارمند',
          period_key: '1405-01', net_amount_rial: '1000000', period_status: 'issued',
        }],
      };
      if (sql.includes('sum(amount_rial)')) return { rowCount: 1, rows: [{ amount_rial: '250000' }] };
      return { rowCount: 1, rows: [] };
    },
  };
  const command = registry().get('payroll.employee_payment.record');
  const result = await command.operation({
    client, actor,
    payload: {
      statementId, amountRial: '300000', paymentMethod: 'transfer',
      trackingReference: 'TR-001', paymentDateJalali: '1405-01-15',
    },
  });
  assert.equal(result.amountRial, '300000');
  assert.equal(result.outstandingAmountRial, '450000');
  assert.equal(calls.at(-1).params[8], '1405-01-15');
  assert.equal(calls.at(-1).params[9], '2026-04-04');
});

test('employee payroll payment prevents overpayment and rejects unexpected fields', async () => {
  const client = {
    query: async (sql) => {
      if (sql.includes('FROM dr.payroll_statements s')) return {
        rowCount: 1, rows: [{
          id: statementId, staff_id: actor.userId, staff_name_snapshot: 'کارمند',
          period_key: '1405-01', net_amount_rial: '1000', period_status: 'issued',
        }],
      };
      if (sql.includes('sum(amount_rial)')) return { rowCount: 1, rows: [{ amount_rial: '900' }] };
      throw new Error('Payment must not be inserted.');
    },
  };
  const command = registry().get('payroll.employee_payment.record');
  await assert.rejects(command.operation({
    client, actor,
    payload: { statementId, amountRial: '101', paymentMethod: 'cash', paymentDateJalali: '1405-01-15' },
  }), { code: 'PAYROLL_PAYMENT_EXCEEDS_OUTSTANDING' });
  await assert.rejects(command.operation({
    client, actor,
    payload: { statementId, amountRial: '1', paymentMethod: 'cash', paymentDateJalali: '1405-01-15', isManager: true },
  }), { code: 'UNEXPECTED_PAYROLL_PAYMENT_FIELD' });
});


test('payroll issuance creates immutable statements with exact Rial arithmetic and shift assignment units', async () => {
  const calls = [];
  const client = {
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('FROM dr.payroll_periods')) return {
        rowCount: 1, rows: [{
          id: '33333333-3333-4333-8333-333333333333', period_key: '1405-01',
          start_jalali: '1405-01-01', end_jalali: '1405-01-31',
          start_gregorian: '2026-03-21', end_gregorian: '2026-04-20', status: 'draft',
        }],
      };
      if (sql.includes('FROM dr.staff_members s')) return {
        rowCount: 2, rows: [
          {
            staff_id: '44444444-4444-4444-8444-444444444444', full_name: 'کارمند ماهانه',
            position_code: 'reception', compensation_id: '55555555-5555-4555-8555-555555555555',
            compensation_model: 'monthly', base_amount_rial: '500000', hourly_amount_rial: '10000',
            per_shift_amount_rial: '0', overtime_multiplier: '1.400',
            effective_from_jalali: '1404-12-01', shift_count: '20', shift_units: '20',
            worked_minutes: '9600', overtime_minutes: '60', additions: '20000', deductions: '10000',
          },
          {
            staff_id: '66666666-6666-4666-8666-666666666666', full_name: 'دستیار دوپزشک',
            position_code: 'assistant', compensation_id: '77777777-7777-4777-8777-777777777777',
            compensation_model: 'per_shift', base_amount_rial: '0', hourly_amount_rial: '0',
            per_shift_amount_rial: '100000', overtime_multiplier: '1.400',
            effective_from_jalali: '1404-12-01', shift_count: '1', shift_units: '2',
            worked_minutes: '480', overtime_minutes: '0', additions: '0', deductions: '0',
          },
        ],
      };
      return { rowCount: 1, rows: [] };
    },
  };
  const command = registry().get('payroll.period.manage');
  const result = await command.operation({ client, actor, payload: { periodKey: '1405-01' } });
  assert.equal(result.status, 'issued');
  assert.equal(result.statementCount, 2);
  const inserts = calls.filter((call) => call.sql.includes('INSERT INTO dr.payroll_statements'));
  assert.equal(inserts.length, 2);
  assert.equal(inserts[0].params[9], '534000');
  assert.equal(inserts[0].params[10], '10000');
  assert.equal(inserts[0].params[11], '524000');
  assert.equal(inserts[1].params[11], '200000');
  assert.equal(JSON.parse(inserts[1].params[7]).paidShiftUnits, 2);
  assert.ok(calls.some((call) => call.sql.includes("UPDATE dr.payroll_periods SET status='issued'")));
});

test('payroll issuance fails closed for missing compensation or commission-based staff', async () => {
  const period = {
    id: '33333333-3333-4333-8333-333333333333', period_key: '1405-01',
    start_jalali: '1405-01-01', end_jalali: '1405-01-31',
    start_gregorian: '2026-03-21', end_gregorian: '2026-04-20', status: 'draft',
  };
  const command = registry().get('payroll.period.manage');
  const missing = { query: async (sql) => sql.includes('FROM dr.payroll_periods')
    ? { rowCount: 1, rows: [period] }
    : { rowCount: 1, rows: [{ compensation_id: null, compensation_model: null }] } };
  await assert.rejects(command.operation({ client: missing, actor, payload: { periodKey: '1405-01' } }), {
    code: 'PAYROLL_COMPENSATION_MISSING_FOR_ACTIVE_STAFF',
  });
  const commission = { query: async (sql) => sql.includes('FROM dr.payroll_periods')
    ? { rowCount: 1, rows: [period] }
    : { rowCount: 1, rows: [{ compensation_id: '55555555-5555-4555-8555-555555555555', compensation_model: 'fixed_plus_commission' }] } };
  await assert.rejects(command.operation({ client: commission, actor, payload: { periodKey: '1405-01' } }), {
    code: 'PAYROLL_COMMISSION_CALCULATION_NOT_READY',
  });
});

test('payroll issuance rejects malformed period keys before database access', async () => {
  const command = registry().get('payroll.period.manage');
  const client = { query: async () => { throw new Error('unexpected SQL'); } };
  await assert.rejects(command.operation({
    client, actor, payload: { periodKey: '1405-1' },
  }), { code: 'INVALID_PAYROLL_PERIOD_KEY' });
  await assert.rejects(command.operation({
    client, actor, payload: { periodKey: '1405-13' },
  }), { code: 'INVALID_PAYROLL_PERIOD_KEY' });
});

test('payroll period issuance is manager-only and is registered under its own permission', async () => {
  const command = registry().get('payroll.period.manage');
  assert.equal(command.permissionId, 'payroll.period.manage');
  assert.equal(await command.assertScope({ actor: { isManager: false } }), false);
  assert.equal(await command.assertScope({ actor }), true);
});


test('compensation term creation validates ranges and blocks overlapping terms', async () => {
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.startsWith('SELECT id FROM dr.staff_members')) return { rowCount: 1, rows: [{ id: actor.userId }] };
    if (sql.startsWith('SELECT 1 FROM dr.staff_compensation_terms')) return { rowCount: 0, rows: [] };
    return { rowCount: 1, rows: [] };
  } };
  const command = registry().get('staff.compensation.edit');
  const result = await command.operation({
    client, actor,
    payload: {
      staffId: actor.userId, effectiveFromJalali: '1405-01-01',
      effectiveToJalali: '1405-01-31', compensationModel: 'hourly',
      baseAmountRial: '0', hourlyAmountRial: '250000', perShiftAmountRial: '0',
      overtimeMultiplier: '1.4', reason: 'قرارداد ساعتی ماهانه',
    },
  });
  assert.equal(result.compensationModel, 'hourly');
  assert.equal(calls.at(-1).params[8], '1.400');
  const overlapping = { query: async (sql) => sql.startsWith('SELECT id FROM dr.staff_members')
    ? { rowCount: 1, rows: [{ id: actor.userId }] }
    : { rowCount: 1, rows: [{}] } };
  await assert.rejects(command.operation({
    client: overlapping, actor,
    payload: {
      staffId: actor.userId, effectiveFromJalali: '1405-01-15',
      compensationModel: 'monthly', baseAmountRial: '1000000', reason: 'قرارداد جدید',
    },
  }), { code: 'COMPENSATION_TERM_DATE_OVERLAP' });
});

test('payroll adjustment creation stores positive Rial values and rejects invalid directions', async () => {
  const client = { query: async (sql) => sql.startsWith('SELECT id FROM dr.staff_members')
    ? { rowCount: 1, rows: [{ id: actor.userId }] }
    : { rowCount: 1, rows: [] } };
  const command = registry().get('payroll.adjustment.create');
  const result = await command.operation({
    client, actor,
    payload: {
      staffId: actor.userId, periodKey: '1405-01', direction: 'addition',
      amountRial: '500000', categoryCode: 'bonus', reason: 'پاداش عملکرد',
    },
  });
  assert.equal(result.amountRial, '500000');
  await assert.rejects(command.operation({
    client, actor,
    payload: {
      staffId: actor.userId, periodKey: '1405-01', direction: 'credit',
      amountRial: '500000', categoryCode: 'bonus', reason: 'پاداش',
    },
  }), { code: 'INVALID_PAYROLL_ADJUSTMENT_DIRECTION' });
});

test('staff shift creation snapshots employee and two doctor assignments', async () => {
  const calls = [];
  const staffId = '88888888-8888-4888-8888-888888888888';
  const doctorA = '99999999-9999-4999-8999-999999999999';
  const doctorB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('WHERE id=$1::uuid AND status=\'active\'')) {
      return { rowCount: 1, rows: [{ id: staffId, full_name: 'دستیار' }] };
    }
    if (sql.includes('id = ANY($1::uuid[])')) return {
      rowCount: 2, rows: [{ id: doctorA, full_name: 'پزشک اول' }, { id: doctorB, full_name: 'پزشک دوم' }],
    };
    return { rowCount: 1, rows: [] };
  } };
  const command = registry().get('shift.create');
  const result = await command.operation({
    client, actor,
    payload: {
      staffId, workDateJalali: '۱۴۰۵/۰۱/۰۱', startTimeLocal: '08:00',
      endTimeLocal: '16:00', attendanceState: 'present', overtimeMinutes: 30,
      doctorStaffIds: [doctorA, doctorB],
    },
  });
  assert.equal(result.assignedDoctorCount, 2);
  assert.equal(calls.filter((call) => call.sql.includes('INSERT INTO dr.shift_doctor_assignments')).length, 2);
  assert.equal(calls.find((call) => call.sql.includes('INSERT INTO dr.staff_shifts')).params[4], '2026-03-21');
});


test('staff shift correction is append-only and cannot alter an issued payroll period', async () => {
  const shiftId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const command = registry().get('shift.attendance.change');
  const calls = [];
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM dr.staff_shifts sh WHERE')) return {
      rowCount: 1, rows: [{ id: shiftId, work_date_gregorian: '2026-03-21' }],
    };
    if (sql.includes('FROM dr.payroll_periods')) return { rowCount: 0, rows: [] };
    return { rowCount: 1, rows: [] };
  } };
  const result = await command.operation({
    client, actor, payload: { shiftId, reason: 'ثبت ساعت پایان اشتباه بود' },
  });
  assert.equal(result.status, 'voided');
  assert.equal(result.replacementRequired, true);
  assert.ok(calls.at(-1).sql.includes('INSERT INTO dr.staff_shift_void_events'));

  const lockedClient = { query: async (sql) => sql.includes('FROM dr.staff_shifts sh WHERE')
    ? { rowCount: 1, rows: [{ id: shiftId, work_date_gregorian: '2026-03-21' }] }
    : { rowCount: 1, rows: [{}] } };
  await assert.rejects(command.operation({
    client: lockedClient, actor, payload: { shiftId, reason: 'اصلاح پس از صدور' },
  }), { code: 'SHIFT_BELONGS_TO_ISSUED_PAYROLL' });
});

test('payroll adjustment write rejects an unassigned staff target before business reads or writes', async () => {
  const command = registry().get('payroll.adjustment.create');
  let businessSql = 0;
  const client = { query: async (sql) => {
    if (String(sql).includes('user_staff_scope_grants')) return { rowCount: 1, rows: [{ allowed: false }] };
    businessSql += 1;
    throw new Error('Business SQL must not run without staff scope');
  } };
  await assert.rejects(command.operation({
    client, actor: { userId: actor.userId, displayName: 'کاربر', isManager: false },
    payload: { staffId: statementId, periodKey: '1405-01', direction: 'addition', amountRial: '1000', categoryCode: 'bonus', reason: 'پاداش عملکرد' },
  }), { code: 'RESOURCE_SCOPE_DENIED', status: 403 });
  assert.equal(businessSql, 0);
});

test('payroll employee payment SQL hides statements outside staff scope before row locking', async () => {
  const command = registry().get('payroll.employee_payment.record');
  const calls = [];
  const client = { query: async (sql) => {
    calls.push(String(sql));
    if (String(sql).includes('FROM dr.payroll_statements s')) {
      assert.match(String(sql), /user_staff_scope_grants/);
      return { rowCount: 0, rows: [] };
    }
    throw new Error('No paid-total or write SQL should run for an out-of-scope statement');
  } };
  await assert.rejects(command.operation({
    client, actor: { userId: actor.userId, displayName: 'کاربر', isManager: false },
    payload: { statementId, amountRial: '1000', paymentMethod: 'cash', paymentDateJalali: '1405-01-15' },
  }), { code: 'PAYROLL_STATEMENT_NOT_FOUND', status: 404 });
  assert.equal(calls.length, 1);
});
