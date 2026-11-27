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
    assertScope: async () => true, operation,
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

export function registerPayrollCommands(registry) {
  register(registry, 'payroll.period.create', createPeriod);
  register(registry, 'payroll.payment.record', recordEmployeePayment);
  return registry;
}
