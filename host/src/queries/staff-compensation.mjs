import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { hasAnyStaffResourceScope, hasStaffResourceScope } from '../security/resource-scope.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code){throw new QueryAuthorizationError(code,400);}
function decodeCursor(value){
  if(value===null)return null;
  try{
    const json=Buffer.from(value,'base64url').toString('utf8');
    const cursor=JSON.parse(json);
    if(Buffer.from(json,'utf8').toString('base64url')!==value||!cursor||typeof cursor!=='object'||Array.isArray(cursor)
      ||Object.keys(cursor).sort().join(',')!=='effectiveFrom,id,staffId'
      ||typeof cursor.effectiveFrom!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(cursor.effectiveFrom)
      ||typeof cursor.id!=='string'||!UUID.test(cursor.id)
      ||typeof cursor.staffId!=='string'||!UUID.test(cursor.staffId))throw new Error();
    return cursor;
  }catch{invalid('INVALID_COMPENSATION_CURSOR');}
}
function encodeCursor(row){
  return Buffer.from(JSON.stringify({
    staffId:row.staff_id,effectiveFrom:row.effective_from_jalali,id:row.compensation_id,
  }),'utf8').toString('base64url');
}
function normalizeCriteria(criteria){
  if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype
    ||Object.keys(criteria).some((key)=>key!=='staffId'))invalid('INVALID_COMPENSATION_QUERY');
  const staffId=criteria.staffId??null;
  if(staffId!==null&&(typeof staffId!=='string'||!UUID.test(staffId)))invalid('INVALID_PAYROLL_STAFF_ID');
  return {staffId};
}
export function registerStaffCompensationQuery(registry){
  const id='staff.compensation.view';
  if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Staff compensation query registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,resource:'staff_compensation',maxExecutionMs:5000,
    assertScope:async({client,actor,criteria})=>{
      if(actor?.isManager===true)return true;
      const f=normalizeCriteria(criteria);
      return f.staffId?hasStaffResourceScope(client,actor,f.staffId):hasAnyStaffResourceScope(client,actor);
    },
    query:async({client,actor,criteria,page})=>{
      const f=normalizeCriteria(criteria);
      const cursor=decodeCursor(page.cursor);
      const result=await client.query(
        'SELECT c.id::text AS compensation_id,c.staff_id::text AS staff_id,s.full_name AS staff_name,'+
        'c.effective_from_jalali::text AS effective_from_jalali,c.effective_to_jalali::text AS effective_to_jalali,'+
        'c.compensation_model,c.base_amount_rial::text AS base_amount_rial,c.hourly_amount_rial::text AS hourly_amount_rial,'+
        'c.per_shift_amount_rial::text AS per_shift_amount_rial,c.overtime_multiplier::text AS overtime_multiplier,'+
        'c.reason,c.creator_label_snapshot,c.created_at_utc '+
        'FROM dr.staff_compensation_terms c JOIN dr.staff_members s ON s.id=c.staff_id '+
        'WHERE ($1::uuid IS NULL OR c.staff_id=$1::uuid) '+
        'AND ($2::boolean OR EXISTS (SELECT 1 FROM dr.user_staff_scope_grants ss WHERE ss.user_id=$3::uuid AND ss.staff_id=c.staff_id)) '+
        'AND ($4::uuid IS NULL OR c.staff_id>$4::uuid OR (c.staff_id=$4::uuid AND c.effective_from_jalali<$5::dr.jalali_date) '+
        'OR (c.staff_id=$4::uuid AND c.effective_from_jalali=$5::dr.jalali_date AND c.id<$6::uuid)) '+
        'ORDER BY c.staff_id ASC,c.effective_from_jalali DESC,c.id DESC LIMIT $7',
        [f.staffId,actor?.isManager===true,actor?.userId??null,cursor?.staffId??null,
          cursor?.effectiveFrom??null,cursor?.id??null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      return {
        items:visible.map((row)=>({
          compensationId:row.compensation_id,staffId:row.staff_id,staffName:row.staff_name,
          effectiveFromJalali:row.effective_from_jalali,effectiveToJalali:row.effective_to_jalali,
          compensationModel:row.compensation_model,baseAmountRial:row.base_amount_rial,
          hourlyAmountRial:row.hourly_amount_rial,perShiftAmountRial:row.per_shift_amount_rial,
          overtimeMultiplier:row.overtime_multiplier,reason:row.reason,
          createdBy:row.creator_label_snapshot,createdAtUtc:row.created_at_utc,
        })),
        nextCursor:result.rows.length>page.limit&&visible.length?encodeCursor(visible[visible.length-1]):null,
      };
    },
  }));
  return registry;
}
