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
