import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';

function fail(code) { throw new QueryAuthorizationError(code,400); }
function criteriaOf(criteria) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria)!==Object.prototype
    || Object.keys(criteria).some((k)=>!['fromJalali','toJalali','category','method'].includes(k))) fail('INVALID_EXPENSE_QUERY');
  const from=criteria.fromJalali ?? null, to=criteria.toJalali ?? null;
  for (const v of [from,to]) if (v!==null) {
    if (typeof v!=='string' || !/^1[34][0-9]{2}-(0[1-9]|1[0-2])-[0-3][0-9]$/.test(v)) fail('INVALID_EXPENSE_DATE_FILTER');
    try { normalizeJalaliDateInput(v); } catch { fail('INVALID_EXPENSE_DATE_FILTER'); }
  }
  if (from && to && from>to) fail('INVALID_EXPENSE_DATE_RANGE');
  const category=criteria.category ?? null;
  if (category!==null && (typeof category!=='string' || category.trim().length<1 || category.length>100)) fail('INVALID_EXPENSE_CATEGORY_FILTER');
  const method=criteria.method ?? null;
  if (method!==null && !['cash','card','transfer','other'].includes(method)) fail('INVALID_EXPENSE_METHOD_FILTER');
  return {from,to,category:category?.trim() ?? null,method};
}
function encodeCursor(row) {
  return Buffer.from(JSON.stringify({date:row.expense_date_gregorian,id:row.id}),'utf8').toString('base64url');
}
function decodeCursor(value) {
  if (value===null) return null;
  try {
    const json=Buffer.from(value,'base64url').toString('utf8'), c=JSON.parse(json);
    if (Buffer.from(json,'utf8').toString('base64url')!==value || !c || Object.keys(c).sort().join(',')!=='date,id'
      || typeof c.date!=='string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(c.date)
      || typeof c.id!=='string' || !/^[0-9a-f-]{36}$/i.test(c.id)) throw new Error();
    return c;
  } catch { fail('INVALID_EXPENSE_CURSOR'); }
}
export function registerClinicExpenseQuery(registry) {
  const id='expense.register.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Clinic expense query registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,resource:'clinic_finance',maxExecutionMs:5000,assertScope:async()=>true,
    query:async ({client,criteria,page})=>{
      const f=criteriaOf(criteria), cursor=decodeCursor(page.cursor);
      const result=await client.query(
        'SELECT id::text AS id,expense_date_jalali::text AS expense_date_jalali,expense_date_gregorian::text AS expense_date_gregorian,category_label,payee_label,description,amount_rial::text AS amount_rial,method_code,payment_reference,creator_label_snapshot,created_at_utc FROM dr.expenses WHERE ($1::date IS NULL OR expense_date_gregorian >= $1::date) AND ($2::date IS NULL OR expense_date_gregorian <= $2::date) AND ($3::text IS NULL OR category_label=$3) AND ($4::text IS NULL OR method_code=$4) AND ($5::date IS NULL OR expense_date_gregorian<$5::date OR (expense_date_gregorian=$5::date AND id<$6::uuid)) ORDER BY expense_date_gregorian DESC,id DESC LIMIT $7',
        [f.from?toGregorian(f.from):null,f.to?toGregorian(f.to):null,f.category,f.method,cursor?.date ?? null,cursor?.id ?? null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      const totals=await client.query(
        'SELECT COALESCE(sum(amount_rial),0)::text AS total_rial,count(*)::integer AS entry_count FROM dr.expenses WHERE ($1::date IS NULL OR expense_date_gregorian >= $1::date) AND ($2::date IS NULL OR expense_date_gregorian <= $2::date) AND ($3::text IS NULL OR category_label=$3) AND ($4::text IS NULL OR method_code=$4)',
        [f.from?toGregorian(f.from):null,f.to?toGregorian(f.to):null,f.category,f.method],
      );
      return {items:[{entries:visible.map(r=>({expenseId:r.id,expenseDateJalali:r.expense_date_jalali,category:r.category_label,payee:r.payee_label,description:r.description,amountRial:r.amount_rial,method:r.method_code,reference:r.payment_reference,recordedBy:r.creator_label_snapshot,createdAtUtc:r.created_at_utc})),totalFilteredRial:totals.rows[0].total_rial,filteredEntryCount:totals.rows[0].entry_count}],nextCursor:result.rows.length>page.limit&&visible.length?encodeCursor(visible[visible.length-1]):null};
    },
  }));
  return registry;
}
function toGregorian(jalali) { return jalaliToGregorianIsoDate(jalali); }
