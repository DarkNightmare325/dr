import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';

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
function register(registry, id, operation) {
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Payroll command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'payroll', resource: 'payroll', maxExecutionMs: 7000,
    assertScope: async ({ actor }) => actor?.isManager === true, operation,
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
    'WHERE s.id = $1::uuid FOR UPDATE OF s, p',
    [payload.statementId],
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
  if (typeof payload.periodKey !== 'string' || !/^\\d{4}-(0[1-9]|1[0-2])$/.test(payload.periodKey)) {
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
    'extract(epoch FROM ((CASE WHEN x.end_time_local <= x.start_time_local THEN x.end_time_local + interval \'24 hours\' ELSE x.end_time_local END) - x.start_time_local))/60 ELSE 0 END) AS worked_minutes, ' +
    'sum(CASE WHEN x.attendance_state IN (\'present\',\'late\') THEN x.overtime_minutes ELSE 0 END) AS overtime_minutes ' +
    'FROM dr.staff_shifts x LEFT JOIN LATERAL (SELECT count(*)::integer AS assignment_count ' +
    'FROM dr.shift_doctor_assignments d WHERE d.shift_id=x.id) a ON TRUE ' +
    'WHERE x.staff_id=s.id AND x.status=\'approved\' AND x.work_date_gregorian BETWEEN $4::date AND $5::date) sh ON TRUE ' +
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

export function registerPayrollCommands(registry) {
  register(registry, 'payroll.period.create', createPeriod);
  register(registry, 'payroll.payment.record', recordEmployeePayment);
  register(registry, 'payroll.period.manage', issuePeriod);
  return registry;
}
