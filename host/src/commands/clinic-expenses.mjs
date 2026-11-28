import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { assertCurrentWorkdayOpen } from './workdays.mjs';

const METHODS = ['cash','card','transfer','other'];
const MAX_RIAL = 9223372036854775807n;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function text(value, min, max, code) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value) || value.trim().length < min || value.trim().length > max) fail(code);
  return value.trim();
}
function amount(value) {
  const v = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof v !== 'string' || !/^[1-9][0-9]{0,18}$/.test(v) || BigInt(v) > MAX_RIAL) fail('INVALID_EXPENSE_AMOUNT');
  return v;
}
function date(value) {
  if (typeof value !== 'string' || value.length > 24) fail('INVALID_EXPENSE_DATE');
  try { return normalizeJalaliDateInput(value); } catch { fail('INVALID_EXPENSE_DATE'); }
}
export function registerClinicExpenseCommand(registry, { assertWorkdayOpen = assertCurrentWorkdayOpen } = {}) {
  const id = 'expense.create';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Clinic expense command registry collision.');
  registry.set(id, Object.freeze({
    permissionId:id, entityType:'clinic_expense', resource:'clinic_finance', maxExecutionMs:5000,
    assertScope:async () => true,
    operation:async ({client,actor,payload}) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.getPrototypeOf(payload) !== Object.prototype
        || Object.keys(payload).some((key)=>!['expenseDateJalali','category','payee','description','amountRial','method','reference'].includes(key))) fail('INVALID_EXPENSE_PAYLOAD');
      const expenseDate=date(payload.expenseDateJalali);
      const category=text(payload.category,2,100,'INVALID_EXPENSE_CATEGORY');
      const payee=payload.payee == null || payload.payee === '' ? null : text(payload.payee,1,160,'INVALID_EXPENSE_PAYEE');
      const description=text(payload.description,2,500,'INVALID_EXPENSE_DESCRIPTION');
      const amountRial=amount(payload.amountRial);
      if (!METHODS.includes(payload.method)) fail('INVALID_EXPENSE_PAYMENT_METHOD');
      const reference=payload.reference == null || payload.reference === '' ? null : text(payload.reference,1,120,'INVALID_EXPENSE_REFERENCE');
      await assertWorkdayOpen(client, { dateJalali: expenseDate });
      if (reference) {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',[`expense-reference:${reference}`]);
        const duplicate=await client.query('SELECT id FROM dr.expenses WHERE payment_reference=$1 FOR UPDATE',[reference]);
        if (duplicate.rowCount) fail('DUPLICATE_EXPENSE_REFERENCE',409);
      }
      const idValue=randomUUID();
      await client.query(
        'INSERT INTO dr.expenses (id,expense_date_jalali,expense_date_gregorian,category_label,payee_label,description,amount_rial,method_code,payment_reference,created_by_user_id,creator_label_snapshot) VALUES ($1::uuid,$2::dr.jalali_date,$3::date,$4,$5,$6,$7::bigint,$8,$9,$10::uuid,$11)',
        [idValue,expenseDate,jalaliToGregorianIsoDate(expenseDate),category,payee,description,amountRial,payload.method,reference,actor.userId,actor.displayName],
      );
      return {entityId:idValue,expenseDateJalali:expenseDate,category,amountRial,method:payload.method,status:'recorded'};
    },
  }));
  return registry;
}


const EXPENSE_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function expenseUuid(value) {
  if (typeof value !== 'string' || !EXPENSE_UUID_PATTERN.test(value)) fail('INVALID_EXPENSE_ID');
  return value;
}
function reversalReason(value) {
  const reason = text(value, 3, 500, 'INVALID_EXPENSE_REVERSAL_REASON').normalize('NFC');
  if (reason.length < 3 || reason.length > 500) fail('INVALID_EXPENSE_REVERSAL_REASON');
  return reason;
}

/** Fixed Manager-only command for reasoned, append-only expense reversals. */
export function registerClinicExpenseReversalCommand(registry, { assertWorkdayOpen = assertCurrentWorkdayOpen } = {}) {
  const id = 'expense.reverse';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Clinic expense reversal command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'clinic_expense_reversal', resource: 'clinic_finance', maxExecutionMs: 5000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: async ({ client, actor, payload }) => {
      if (actor?.isManager !== true) fail('MANAGER_REQUIRED', 403);
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || Object.getPrototypeOf(payload) !== Object.prototype
        || Object.keys(payload).some((key) => !['expenseId','reversalDateJalali','amountRial','reason'].includes(key))) {
        fail('INVALID_EXPENSE_REVERSAL_PAYLOAD');
      }
      const expenseId = expenseUuid(payload.expenseId);
      const reversalDate = date(payload.reversalDateJalali);
      const reversalAmount = amount(payload.amountRial);
      const reason = reversalReason(payload.reason);
      await assertWorkdayOpen(client, { dateJalali: reversalDate });
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['expense-reversal:' + expenseId]);
      const original = await client.query(
        'SELECT id::text AS id, expense_date_jalali::text AS expense_date_jalali, ' +
        'expense_date_gregorian::text AS expense_date_gregorian, amount_rial::text AS amount_rial ' +
        'FROM dr.expenses WHERE id = $1::uuid', [expenseId],
      );
      if (original.rowCount !== 1) fail('EXPENSE_NOT_FOUND', 404);
      if (reversalDate < original.rows[0].expense_date_jalali) fail('EXPENSE_REVERSAL_PRECEDES_ORIGINAL');
      const prior = await client.query(
        'SELECT COALESCE(SUM(amount_rial), 0)::text AS reversed_amount_rial ' +
        'FROM dr.expense_reversals WHERE expense_id = $1::uuid', [expenseId],
      );
      const originalAmount = BigInt(original.rows[0].amount_rial);
      const reversedAmount = BigInt(prior.rows[0]?.reversed_amount_rial ?? '0');
      const requestedAmount = BigInt(reversalAmount);
      const remainingAmount = originalAmount - reversedAmount;
      if (requestedAmount > remainingAmount) fail('EXPENSE_REVERSAL_EXCEEDS_BALANCE', 409);
      const reversalId = randomUUID();
      await client.query(
        'INSERT INTO dr.expense_reversals ' +
        '(id, expense_id, reversal_date_jalali, reversal_date_gregorian, amount_rial, reason, created_by_user_id, creator_label_snapshot) ' +
        'VALUES ($1::uuid, $2::uuid, $3::dr.jalali_date, $4::date, $5::bigint, $6, $7::uuid, $8)',
        [reversalId, expenseId, reversalDate, jalaliToGregorianIsoDate(reversalDate),
          reversalAmount, reason, actor.userId, actor.displayName],
      );
      return {
        entityId: reversalId, expenseId, reversalDateJalali: reversalDate, amountRial: reversalAmount,
        remainingReversibleRial: (remainingAmount - requestedAmount).toString(), reason, status: 'reversed',
      };
    },
  }));
  return registry;
}
