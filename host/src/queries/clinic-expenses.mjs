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
      || typeof c.date!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(c.date)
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
      const filters = '($1::date IS NULL OR e.expense_date_gregorian >= $1::date) ' +
        'AND ($2::date IS NULL OR e.expense_date_gregorian <= $2::date) ' +
        'AND ($3::text IS NULL OR e.category_label=$3) AND ($4::text IS NULL OR e.method_code=$4)';
      const result=await client.query(
        'SELECT e.id::text AS id,e.expense_date_jalali::text AS expense_date_jalali,'+
        'e.expense_date_gregorian::text AS expense_date_gregorian,e.category_label,e.payee_label,e.description,'+
        'e.amount_rial::text AS amount_rial,e.method_code,e.payment_reference,e.creator_label_snapshot,e.created_at_utc,'+
        'COALESCE(r.reversed_amount_rial,0)::text AS reversed_amount_rial,'+
        '(e.amount_rial-COALESCE(r.reversed_amount_rial,0))::text AS net_amount_rial,'+
        "COALESCE(r.reversals,'[]'::jsonb) AS reversals "+
        'FROM dr.expenses e LEFT JOIN LATERAL ('+
        'SELECT SUM(er.amount_rial) AS reversed_amount_rial,'+
        "jsonb_agg(jsonb_build_object('reversalId',er.id::text,'reversalDateJalali',er.reversal_date_jalali::text,"+
        "'amountRial',er.amount_rial::text,'reason',er.reason,'recordedBy',er.creator_label_snapshot,"+
        "'createdAtUtc',er.created_at_utc) ORDER BY er.reversal_date_gregorian,er.id) AS reversals "+
        'FROM dr.expense_reversals er WHERE er.expense_id=e.id) r ON TRUE '+
        'WHERE '+filters+' AND ($5::date IS NULL OR e.expense_date_gregorian<$5::date '+
        'OR (e.expense_date_gregorian=$5::date AND e.id<$6::uuid)) '+
        'ORDER BY e.expense_date_gregorian DESC,e.id DESC LIMIT $7',
        [f.from?toGregorian(f.from):null,f.to?toGregorian(f.to):null,f.category,f.method,
          cursor?.date ?? null,cursor?.id ?? null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      const totals=await client.query(
        'SELECT COALESCE(SUM(e.amount_rial),0)::text AS gross_total_rial,'+
        'COALESCE(SUM(COALESCE(r.reversed_amount_rial,0)),0)::text AS reversed_total_rial,'+
        'COALESCE(SUM(e.amount_rial-COALESCE(r.reversed_amount_rial,0)),0)::text AS net_total_rial,'+
        'COUNT(e.id)::integer AS entry_count FROM dr.expenses e LEFT JOIN LATERAL ('+
        'SELECT SUM(er.amount_rial) AS reversed_amount_rial FROM dr.expense_reversals er WHERE er.expense_id=e.id) r ON TRUE '+
        'WHERE '+filters,
        [f.from?toGregorian(f.from):null,f.to?toGregorian(f.to):null,f.category,f.method],
      );
      const summary=totals.rows[0] ?? {};
      return {items:[{
        entries:visible.map(r=>({
          expenseId:r.id,expenseDateJalali:r.expense_date_jalali,category:r.category_label,payee:r.payee_label,
          description:r.description,amountRial:r.amount_rial,reversedAmountRial:r.reversed_amount_rial,
          netAmountRial:r.net_amount_rial,reversals:Array.isArray(r.reversals)?r.reversals:[],
          method:r.method_code,reference:r.payment_reference,recordedBy:r.creator_label_snapshot,createdAtUtc:r.created_at_utc,
        })),
        grossFilteredRial:summary.gross_total_rial ?? '0',
        reversedFilteredRial:summary.reversed_total_rial ?? '0',
        totalFilteredRial:summary.net_total_rial ?? '0',
        filteredEntryCount:summary.entry_count ?? 0,
      }],nextCursor:result.rows.length>page.limit&&visible.length?encodeCursor(visible[visible.length-1]):null};
    },
  }));
  return registry;
}
function toGregorian(jalali) { return jalaliToGregorianIsoDate(jalali); }
