import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasAnyStaffResourceScope, hasStaffResourceScope, hasDoctorResourceScope } from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_RIAL = 9223372036854775807n;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_PAYROLL_PAYLOAD');
}
function date(value, code) {
  if (typeof value !== 'string' || value.length > 24) fail(code);
  try { return normalizeJalaliDateInput(value); } catch { fail(code); }
}
function rial(value) {
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof normalized !== 'string' || !/^[1-9][0-9]{0,18}$/.test(normalized)
    || BigInt(normalized) > MAX_RIAL) fail('INVALID_PAYROLL_PAYMENT_AMOUNT');
  return normalized;
}
function register(registry, id, operation, assertScope = async ({ actor }) => actor?.isManager === true) {
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Payroll command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'payroll', resource: 'payroll', maxExecutionMs: 7000,
    assertScope, operation,
  }));
}

async function createPeriod({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((key) => !['periodKey', 'startDateJalali', 'endDateJalali'].includes(key))) {
    fail('UNEXPECTED_PAYROLL_PERIOD_FIELD');
  }
  if (typeof payload.periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.periodKey)) {
    fail('INVALID_PAYROLL_PERIOD_KEY');
  }
  const start = date(payload.startDateJalali, 'INVALID_PAYROLL_PERIOD_START');
  const end = date(payload.endDateJalali, 'INVALID_PAYROLL_PERIOD_END');
  if (start.slice(0, 7) !== payload.periodKey || end.slice(0, 7) !== payload.periodKey || end < start) fail('PAYROLL_PERIOD_DATE_MISMATCH');
  const startGregorian = jalaliToGregorianIsoDate(start);
  const endGregorian = jalaliToGregorianIsoDate(end);
  const id = randomUUID();
  try {
    await client.query(
      'INSERT INTO dr.payroll_periods (id, period_key, start_date_jalali, end_date_jalali, start_date_gregorian, end_date_gregorian, created_by_user_id, creator_label_snapshot) ' +
      'VALUES ($1::uuid, $2, $3::dr.jalali_date, $4::dr.jalali_date, $5::date, $6::date, $7::uuid, $8)',
      [id, payload.periodKey, start, end, startGregorian, endGregorian, actor.userId, actor.displayName],
    );
  } catch (error) {
    if (error?.code === '23505') fail('PAYROLL_PERIOD_ALREADY_EXISTS', 409);
    throw error;
  }
  return { entityId: id, periodKey: payload.periodKey, status: 'draft' };
}

async function recordEmployeePayment({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((key) => ![
    'statementId', 'amountRial', 'paymentMethod', 'trackingReference', 'paymentDateJalali',
  ].includes(key))) fail('UNEXPECTED_PAYROLL_PAYMENT_FIELD');
  if (typeof payload.statementId !== 'string' || !UUID.test(payload.statementId)) fail('INVALID_PAYROLL_STATEMENT_ID');
  if (!['cash', 'card', 'transfer', 'other'].includes(payload.paymentMethod)) fail('INVALID_PAYROLL_PAYMENT_METHOD');
  const amount = rial(payload.amountRial);
  const paymentDate = date(payload.paymentDateJalali, 'INVALID_PAYROLL_PAYMENT_DATE');
  const gregorianDate = jalaliToGregorianIsoDate(paymentDate);
  let reference = null;
  if (payload.trackingReference !== undefined && payload.trackingReference !== null) {
    if (typeof payload.trackingReference !== 'string') fail('INVALID_PAYROLL_TRACKING_REFERENCE');
    reference = payload.trackingReference.normalize('NFC').trim();
    if (!reference || reference.length > 120 || /[\u0000-\u001f\u007f]/.test(reference)) fail('INVALID_PAYROLL_TRACKING_REFERENCE');
  }

  const statement = await client.query(
    'SELECT s.id::text AS id, s.staff_id::text AS staff_id, s.staff_name_snapshot, s.period_key, ' +
    's.net_amount_rial::text AS net_amount_rial, p.status AS period_status ' +
    'FROM dr.payroll_statements s JOIN dr.payroll_periods p ON p.id = s.payroll_period_id ' +
    'WHERE s.id = $1::uuid AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_staff_scope_grants ss WHERE ss.user_id=$3::uuid AND ss.staff_id=s.staff_id)) FOR UPDATE OF s, p',
    [payload.statementId, actor?.isManager===true, actor?.userId??null],
  );
  if (statement.rowCount !== 1) fail('PAYROLL_STATEMENT_NOT_FOUND', 404);
  const row = statement.rows[0];
  if (!['issued', 'closed'].includes(row.period_status)) fail('PAYROLL_STATEMENT_NOT_ISSUED', 409);
  const paid = await client.query(
    'SELECT COALESCE(sum(amount_rial), 0)::text AS amount_rial FROM dr.employee_payroll_payments WHERE statement_id = $1::uuid',
    [payload.statementId],
  );
  const outstanding = BigInt(row.net_amount_rial) - BigInt(paid.rows[0].amount_rial);
  if (outstanding <= 0n) fail('PAYROLL_STATEMENT_ALREADY_PAID', 409);
  if (BigInt(amount) > outstanding) fail('PAYROLL_PAYMENT_EXCEEDS_OUTSTANDING', 409);

  const id = randomUUID();
  await client.query(
    'INSERT INTO dr.employee_payroll_payments (id, statement_id, staff_id, staff_name_snapshot, period_key, amount_rial, payment_method, tracking_reference, payment_date_jalali, payment_date_gregorian, paid_by_user_id, paid_by_label_snapshot) ' +
    'VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::bigint, $7, $8, $9::dr.jalali_date, $10::date, $11::uuid, $12)',
    [id, payload.statementId, row.staff_id, row.staff_name_snapshot, row.period_key, amount,
      payload.paymentMethod, reference, paymentDate, gregorianDate, actor.userId, actor.displayName],
  );
  return {
    entityId: id, statementId: payload.statementId, staffId: row.staff_id,
    amountRial: amount, outstandingAmountRial: (outstanding - BigInt(amount)).toString(), status: 'recorded',
  };
}


async function issuePeriod({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((key) => key !== 'periodKey')) fail('UNEXPECTED_PAYROLL_ISSUE_FIELD');
  if (typeof payload.periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.periodKey)) {
    fail('INVALID_PAYROLL_PERIOD_KEY');
  }
  const periodResult = await client.query(
    'SELECT id::text AS id, period_key, start_date_jalali::text AS start_jalali, ' +
    'end_date_jalali::text AS end_jalali, start_date_gregorian::text AS start_gregorian, ' +
    'end_date_gregorian::text AS end_gregorian, status FROM dr.payroll_periods ' +
    'WHERE period_key = $1 FOR UPDATE',
    [payload.periodKey],
  );
  if (periodResult.rowCount !== 1) fail('PAYROLL_PERIOD_NOT_FOUND', 404);
  const period = periodResult.rows[0];
  if (period.status !== 'draft') fail('PAYROLL_PERIOD_NOT_DRAFT', 409);

  const staffResult = await client.query(
    'SELECT s.id::text AS staff_id, s.full_name, s.position_code, ' +
    'c.id::text AS compensation_id, c.compensation_model, c.base_amount_rial::text AS base_amount_rial, ' +
    'c.hourly_amount_rial::text AS hourly_amount_rial, c.per_shift_amount_rial::text AS per_shift_amount_rial, ' +
    'c.overtime_multiplier::text AS overtime_multiplier, c.effective_from_jalali::text AS effective_from_jalali, ' +
    'EXISTS (SELECT 1 FROM dr.staff_compensation_terms c2 WHERE c2.staff_id=s.id ' +
    'AND c2.effective_from_jalali > $2::dr.jalali_date AND c2.effective_from_jalali <= $3::dr.jalali_date) AS has_midperiod_change, ' +
    'COALESCE(sh.shift_count, 0)::text AS shift_count, COALESCE(sh.shift_units, 0)::text AS shift_units, ' +
    'COALESCE(sh.worked_minutes, 0)::text AS worked_minutes, COALESCE(sh.overtime_minutes, 0)::text AS overtime_minutes, ' +
    'COALESCE(adj.additions, 0)::text AS additions, COALESCE(adj.deductions, 0)::text AS deductions ' +
    'FROM dr.staff_members s ' +
    'LEFT JOIN LATERAL (SELECT x.* FROM dr.staff_compensation_terms x WHERE x.staff_id=s.id ' +
    'AND x.effective_from_jalali <= $2::dr.jalali_date ' +
    'AND (x.effective_to_jalali IS NULL OR x.effective_to_jalali >= $3::dr.jalali_date) ' +
    'ORDER BY x.effective_from_jalali DESC, x.created_at_utc DESC LIMIT 1) c ON TRUE ' +
    'LEFT JOIN LATERAL (SELECT count(*) AS shift_count, ' +
    'sum(CASE WHEN x.attendance_state IN (\'present\',\'late\') ' +
    'THEN CASE WHEN a.assignment_count > 0 THEN a.assignment_count ELSE 1 END ELSE 0 END) AS shift_units, ' +
    'sum(CASE WHEN x.attendance_state IN (\'present\',\'late\') THEN ' +
    'floor(extract(epoch FROM ((CASE WHEN x.end_time_local <= x.start_time_local THEN x.end_time_local + interval \'24 hours\' ELSE x.end_time_local END) - x.start_time_local))/60)::bigint ELSE 0 END) AS worked_minutes, ' +
    'sum(CASE WHEN x.attendance_state IN (\'present\',\'late\') THEN x.overtime_minutes ELSE 0 END) AS overtime_minutes ' +
    'FROM dr.staff_shifts x LEFT JOIN LATERAL (SELECT count(*)::integer AS assignment_count ' +
    'FROM dr.shift_doctor_assignments d WHERE d.shift_id=x.id) a ON TRUE ' +
    'WHERE x.staff_id=s.id AND x.status=\'approved\' AND x.work_date_gregorian BETWEEN $4::date AND $5::date ' +
    'AND NOT EXISTS (SELECT 1 FROM dr.staff_shift_void_events v WHERE v.shift_id=x.id)) sh ON TRUE ' +
    'LEFT JOIN LATERAL (SELECT sum(amount_rial) FILTER (WHERE direction=\'addition\') AS additions, ' +
    'sum(amount_rial) FILTER (WHERE direction=\'deduction\') AS deductions ' +
    'FROM dr.payroll_adjustments z WHERE z.staff_id=s.id AND z.payroll_period_key=$1) adj ON TRUE ' +
    'WHERE s.status=\'active\' ORDER BY s.id',
    [payload.periodKey, period.start_jalali, period.end_jalali, period.start_gregorian, period.end_gregorian],
  );

  if (staffResult.rows.length === 0) fail('PAYROLL_NO_ACTIVE_STAFF', 409);
  if (staffResult.rows.some((row) => row.has_midperiod_change)) {
    fail('PAYROLL_COMPENSATION_CHANGED_DURING_PERIOD', 409);
  }
  if (staffResult.rows.some((row) => !row.compensation_id)) {
    fail('PAYROLL_COMPENSATION_MISSING_FOR_ACTIVE_STAFF', 409);
  }
  if (staffResult.rows.some((row) => row.compensation_model === 'fixed_plus_commission')) {
    fail('PAYROLL_COMMISSION_CALCULATION_NOT_READY', 409);
  }

  const issued = [];
  for (const staff of staffResult.rows) {
    const shiftCount = BigInt(staff.shift_count);
    const shiftUnits = BigInt(staff.shift_units);
    const workedMinutes = BigInt(staff.worked_minutes);
    const overtimeMinutes = BigInt(staff.overtime_minutes);
    const base = BigInt(staff.base_amount_rial);
    const hourly = BigInt(staff.hourly_amount_rial);
    const perShift = BigInt(staff.per_shift_amount_rial);
    const additions = BigInt(staff.additions);
    const deductions = BigInt(staff.deductions);
    const multiplier = Number(staff.overtime_multiplier);
    let basePay = 0n;
    let overtimePay = 0n;
    if (staff.compensation_model === 'monthly') {
      basePay = base;
    } else if (staff.compensation_model === 'hourly') {
      basePay = (hourly * workedMinutes) / 60n;
    } else if (staff.compensation_model === 'per_shift') {
      basePay = perShift * shiftUnits;
    } else {
      fail('UNSUPPORTED_PAYROLL_COMPENSATION_MODEL', 409);
    }
    const multiplierMilli = BigInt(Math.round(multiplier * 1000));
    overtimePay = (hourly * overtimeMinutes * multiplierMilli) / 60000n;
    const gross = basePay + overtimePay + additions;
    if (deductions > gross) fail('PAYROLL_DEDUCTIONS_EXCEED_GROSS', 409);
    const net = gross - deductions;
    for (const amount of [basePay, overtimePay, additions, deductions, gross, net]) {
      if (amount > MAX_RIAL) fail('PAYROLL_AMOUNT_OVERFLOW', 409);
    }
    const statementId = randomUUID();
    const compensationSnapshot = {
      model: staff.compensation_model,
      effectiveFromJalali: staff.effective_from_jalali,
      baseAmountRial: staff.base_amount_rial,
      hourlyAmountRial: staff.hourly_amount_rial,
      perShiftAmountRial: staff.per_shift_amount_rial,
      overtimeMultiplier: staff.overtime_multiplier,
    };
    const attendanceSnapshot = {
      approvedShiftCount: Number(shiftCount),
      paidShiftUnits: Number(shiftUnits),
      workedMinutes: Number(workedMinutes),
      overtimeMinutes: Number(overtimeMinutes),
    };
    const lines = [
      { code: 'base_pay', amountRial: basePay.toString() },
      { code: 'overtime_pay', amountRial: overtimePay.toString() },
      { code: 'adjustments_addition', amountRial: additions.toString() },
      { code: 'adjustments_deduction', amountRial: deductions.toString(), direction: 'deduction' },
    ];
    await client.query(
      'INSERT INTO dr.payroll_statements (id, payroll_period_id, staff_id, staff_name_snapshot, ' +
      'staff_position_snapshot, period_key, revision, compensation_snapshot, attendance_snapshot, lines_snapshot, ' +
      'gross_amount_rial, deduction_amount_rial, net_amount_rial, paid_amount_rial, payable_amount_rial, ' +
      'issued_by_user_id) VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,1,$7::jsonb,$8::jsonb,$9::jsonb,$10::bigint,$11::bigint,$12::bigint,0,$12::bigint,$13::uuid)',
      [statementId, period.id, staff.staff_id, staff.full_name, staff.position_code, period.period_key,
        JSON.stringify(compensationSnapshot), JSON.stringify(attendanceSnapshot), JSON.stringify(lines),
        gross.toString(), deductions.toString(), net.toString(), actor.userId],
    );
    issued.push({ statementId, staffId: staff.staff_id, netAmountRial: net.toString() });
  }

  await client.query(
    'UPDATE dr.payroll_periods SET status=\'issued\', issued_by_user_id=$2::uuid, issued_at_utc=clock_timestamp() WHERE id=$1::uuid AND status=\'draft\'',
    [period.id, actor.userId],
  );
  return { periodKey: period.period_key, status: 'issued', statementCount: issued.length, statements: issued };
}


function nonNegativeRial(value, code) {
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof normalized !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(normalized)
    || BigInt(normalized) > MAX_RIAL) fail(code);
  return normalized;
}
function cleanText(value, code, max, minimum = 1) {
  if (typeof value !== 'string') fail(code);
  const result = value.normalize('NFC').trim();
  if (result.length < minimum || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) fail(code);
  return result;
}
function uuid(value, code) {
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value;
}
async function createCompensationTerm({ client, actor, payload }) {
  object(payload);
  const allowed = ['staffId','effectiveFromJalali','effectiveToJalali','compensationModel',
    'baseAmountRial','hourlyAmountRial','perShiftAmountRial','overtimeMultiplier','reason'];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) fail('UNEXPECTED_COMPENSATION_FIELD');
  const staffId = uuid(payload.staffId, 'INVALID_PAYROLL_STAFF_ID');
  if (!(await hasStaffResourceScope(client, actor, staffId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const start = date(payload.effectiveFromJalali, 'INVALID_COMPENSATION_START_DATE');
  const end = payload.effectiveToJalali == null ? null : date(payload.effectiveToJalali, 'INVALID_COMPENSATION_END_DATE');
  if (end && end < start) fail('INVALID_COMPENSATION_DATE_RANGE');
  if (!['monthly','hourly','per_shift','fixed_plus_commission'].includes(payload.compensationModel)) fail('INVALID_COMPENSATION_MODEL');
  const base = nonNegativeRial(payload.baseAmountRial ?? '0', 'INVALID_COMPENSATION_BASE_AMOUNT');
  const hourly = nonNegativeRial(payload.hourlyAmountRial ?? '0', 'INVALID_COMPENSATION_HOURLY_AMOUNT');
  const perShift = nonNegativeRial(payload.perShiftAmountRial ?? '0', 'INVALID_COMPENSATION_SHIFT_AMOUNT');
  if (payload.compensationModel === 'hourly' && BigInt(hourly) === 0n) fail('HOURLY_RATE_REQUIRED');
  if (payload.compensationModel === 'per_shift' && BigInt(perShift) === 0n) fail('SHIFT_RATE_REQUIRED');
  const multiplierInput = payload.overtimeMultiplier ?? '1.400';
  const multiplierText = typeof multiplierInput === 'number' ? String(multiplierInput) : multiplierInput;
  if (typeof multiplierText !== 'string' || !/^[1-5](?:\.\d{1,3})?$/.test(multiplierText)) fail('INVALID_OVERTIME_MULTIPLIER');
  const multiplier = Number(multiplierText).toFixed(3);
  const reason = cleanText(payload.reason, 'INVALID_COMPENSATION_REASON', 500, 3);
  const staff = await client.query('SELECT id FROM dr.staff_members WHERE id=$1::uuid AND status=\'active\'', [staffId]);
  if (staff.rowCount !== 1) fail('ACTIVE_STAFF_NOT_FOUND', 404);
  const overlap = await client.query(
    'SELECT 1 FROM dr.staff_compensation_terms WHERE staff_id=$1::uuid ' +
    'AND (effective_to_jalali IS NULL OR effective_to_jalali >= $2::dr.jalali_date) ' +
    'AND ($3::dr.jalali_date IS NULL OR effective_from_jalali <= $3::dr.jalali_date) LIMIT 1',
    [staffId,start,end],
  );
  if (overlap.rowCount) fail('COMPENSATION_TERM_DATE_OVERLAP', 409);
  const id = randomUUID();
  await client.query(
    'INSERT INTO dr.staff_compensation_terms (id,staff_id,effective_from_jalali,effective_to_jalali,' +
    'compensation_model,base_amount_rial,hourly_amount_rial,per_shift_amount_rial,overtime_multiplier,' +
    'reason,created_by_user_id,creator_label_snapshot) VALUES ($1::uuid,$2::uuid,$3::dr.jalali_date,' +
    '$4::dr.jalali_date,$5,$6::bigint,$7::bigint,$8::bigint,$9::numeric,$10,$11::uuid,$12)',
    [id,staffId,start,end,payload.compensationModel,base,hourly,perShift,multiplier,reason,actor.userId,actor.displayName],
  );
  return { entityId:id, staffId, compensationModel:payload.compensationModel, effectiveFromJalali:start, status:'recorded' };
}

async function createPayrollAdjustment({ client, actor, payload }) {
  object(payload);
  const allowed = ['staffId','periodKey','direction','amountRial','categoryCode','reason'];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) fail('UNEXPECTED_PAYROLL_ADJUSTMENT_FIELD');
  const staffId = uuid(payload.staffId, 'INVALID_PAYROLL_STAFF_ID');
  if (!(await hasStaffResourceScope(client, actor, staffId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (typeof payload.periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.periodKey)) fail('INVALID_PAYROLL_PERIOD_KEY');
  if (!['addition','deduction'].includes(payload.direction)) fail('INVALID_PAYROLL_ADJUSTMENT_DIRECTION');
  const amount = rial(payload.amountRial);
  const category = cleanText(payload.categoryCode, 'INVALID_PAYROLL_ADJUSTMENT_CATEGORY', 80, 2);
  const reason = cleanText(payload.reason, 'INVALID_PAYROLL_ADJUSTMENT_REASON', 1000, 3);
  const staff = await client.query('SELECT id FROM dr.staff_members WHERE id=$1::uuid AND status=\'active\'', [staffId]);
  if (staff.rowCount !== 1) fail('ACTIVE_STAFF_NOT_FOUND', 404);
  const id = randomUUID();
  await client.query(
    'INSERT INTO dr.payroll_adjustments (id,staff_id,payroll_period_key,direction,amount_rial,category_code,reason,created_by_user_id,creator_label_snapshot) ' +
    'VALUES ($1::uuid,$2::uuid,$3,$4,$5::bigint,$6,$7,$8::uuid,$9)',
    [id,staffId,payload.periodKey,payload.direction,amount,category,reason,actor.userId,actor.displayName],
  );
  return { entityId:id, staffId, periodKey:payload.periodKey, direction:payload.direction, amountRial:amount, status:'recorded' };
}

async function createStaffShift({ client, actor, payload }) {
  object(payload);
  const allowed = ['staffId','workDateJalali','startTimeLocal','endTimeLocal','attendanceState','overtimeMinutes','notes','doctorStaffIds'];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) fail('UNEXPECTED_STAFF_SHIFT_FIELD');
  const staffId = uuid(payload.staffId, 'INVALID_SHIFT_STAFF_ID');
  if (!(await hasStaffResourceScope(client, actor, staffId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const workDate = date(payload.workDateJalali, 'INVALID_SHIFT_DATE');
  const startTime = payload.startTimeLocal;
  const endTime = payload.endTimeLocal;
  const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
  if (typeof startTime !== 'string' || !timePattern.test(startTime)
    || typeof endTime !== 'string' || !timePattern.test(endTime) || startTime === endTime) fail('INVALID_SHIFT_TIME');
  const start = startTime.length === 5 ? startTime + ':00' : startTime;
  const end = endTime.length === 5 ? endTime + ':00' : endTime;
  if (!['present','absent','late','leave','holiday'].includes(payload.attendanceState)) fail('INVALID_ATTENDANCE_STATE');
  const overtime = payload.overtimeMinutes ?? 0;
  if (!Number.isSafeInteger(overtime) || overtime < 0 || overtime > 1440) fail('INVALID_OVERTIME_MINUTES');
  let notes = null;
  if (payload.notes !== undefined && payload.notes !== null) notes = cleanText(payload.notes, 'INVALID_SHIFT_NOTES', 2000, 0);
  const doctorIds = payload.doctorStaffIds ?? [];
  if (!Array.isArray(doctorIds) || doctorIds.length > 8
    || doctorIds.some((id) => typeof id !== 'string' || !UUID.test(id))
    || new Set(doctorIds).size !== doctorIds.length) fail('INVALID_SHIFT_DOCTOR_ASSIGNMENTS');
  for (const doctorId of doctorIds) {
    if (!(await hasDoctorResourceScope(client, actor, doctorId))) fail('RESOURCE_SCOPE_DENIED', 403);
  }
  const staff = await client.query('SELECT id::text AS id,full_name FROM dr.staff_members WHERE id=$1::uuid AND status=\'active\'', [staffId]);
  if (staff.rowCount !== 1) fail('ACTIVE_STAFF_NOT_FOUND', 404);
  let doctors = [];
  if (doctorIds.length) {
    const result = await client.query(
      'SELECT id::text AS id,full_name FROM dr.staff_members WHERE id = ANY($1::uuid[]) AND status=\'active\' ORDER BY id',
      [doctorIds],
    );
    if (result.rowCount !== doctorIds.length) fail('ACTIVE_SHIFT_DOCTOR_NOT_FOUND', 404);
    doctors = result.rows;
  }
  const id = randomUUID();
  await client.query(
    'INSERT INTO dr.staff_shifts (id,staff_id,staff_name_snapshot,work_date_jalali,work_date_gregorian,' +
    'start_time_local,end_time_local,attendance_state,overtime_minutes,notes,created_by_user_id,creator_label_snapshot,status) ' +
    'VALUES ($1::uuid,$2::uuid,$3,$4::dr.jalali_date,$5::date,$6::time,$7::time,$8,$9,$10,$11::uuid,$12,\'approved\')',
    [id,staffId,staff.rows[0].full_name,workDate,jalaliToGregorianIsoDate(workDate),start,end,
      payload.attendanceState,overtime,notes,actor.userId,actor.displayName],
  );
  for (let index=0; index<doctors.length; index+=1) {
    const doctor = doctors[index];
    await client.query(
      'INSERT INTO dr.shift_doctor_assignments (shift_id,doctor_staff_id,assignment_order,doctor_name_snapshot) VALUES ($1::uuid,$2::uuid,$3,$4)',
      [id,doctor.id,index+1,doctor.full_name],
    );
  }
  return { entityId:id, staffId, workDateJalali:workDate, assignedDoctorCount:doctors.length, status:'approved' };
}


async function voidStaffShift({ client, actor, payload }) {
  object(payload);
  if (Object.keys(payload).some((key) => !['shiftId','reason'].includes(key))) fail('UNEXPECTED_SHIFT_CORRECTION_FIELD');
  const shiftId = uuid(payload.shiftId, 'INVALID_SHIFT_ID');
  const reason = cleanText(payload.reason, 'INVALID_SHIFT_CORRECTION_REASON', 1000, 3);
  const shift = await client.query(
    'SELECT id::text AS id,staff_id::text AS staff_id, work_date_gregorian::text AS work_date_gregorian ' +
    'FROM dr.staff_shifts sh WHERE sh.id=$1::uuid AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_staff_scope_grants ss WHERE ss.user_id=$3::uuid AND ss.staff_id=sh.staff_id)) FOR UPDATE',
    [shiftId,actor?.isManager===true,actor?.userId??null],
  );
  if (shift.rowCount !== 1) fail('STAFF_SHIFT_NOT_FOUND', 404);
  const lockedPeriod = await client.query(
    'SELECT 1 FROM dr.payroll_periods WHERE status IN (\'issued\',\'closed\') ' +
    'AND start_date_gregorian <= $1::date AND end_date_gregorian >= $1::date LIMIT 1',
    [shift.rows[0].work_date_gregorian],
  );
  if (lockedPeriod.rowCount) fail('SHIFT_BELONGS_TO_ISSUED_PAYROLL', 409);
  const id = randomUUID();
  try {
    await client.query(
      'INSERT INTO dr.staff_shift_void_events (id,shift_id,void_reason,voided_by_user_id,voided_by_label_snapshot) ' +
      'VALUES ($1::uuid,$2::uuid,$3,$4::uuid,$5)',
      [id,shiftId,reason,actor.userId,actor.displayName],
    );
  } catch (error) {
    if (error?.code === '23505') fail('STAFF_SHIFT_ALREADY_VOIDED', 409);
    throw error;
  }
  return { entityId:id, shiftId, status:'voided', replacementRequired:true };
}

export function registerPayrollCommands(registry) {
  register(registry, 'payroll.period.create', createPeriod);
  register(registry, 'payroll.employee_payment.record', recordEmployeePayment, async ({ client, actor }) => hasAnyStaffResourceScope(client, actor));
  register(registry, 'payroll.period.manage', issuePeriod);
  register(registry, 'staff.compensation.edit', createCompensationTerm, async ({ client, actor }) => hasAnyStaffResourceScope(client, actor));
  register(registry, 'payroll.adjustment.create', createPayrollAdjustment, async ({ client, actor }) => hasAnyStaffResourceScope(client, actor));
  register(registry, 'shift.create', createStaffShift, async ({ client, actor }) => hasAnyStaffResourceScope(client, actor));
  register(registry, 'shift.attendance.change', voidStaffShift, async ({ client, actor }) => hasAnyStaffResourceScope(client, actor));
  return registry;
}
