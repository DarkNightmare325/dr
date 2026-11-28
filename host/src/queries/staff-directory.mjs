import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasAnyStaffResourceScope, hasAnyDoctorResourceScope } from '../security/resource-scope.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code){throw new QueryAuthorizationError(code,400);}
export function registerStaffDirectoryQuery(registry){
 const id='staff.directory.view';
 if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Staff directory query registry collision.');
 registry.set(id,Object.freeze({
  permissionId:id,resource:'staff_directory',maxExecutionMs:5000,
  assertScope:async({client,actor})=>(await hasAnyStaffResourceScope(client,actor))||(await hasAnyDoctorResourceScope(client,actor)),
  query:async({client,actor,criteria,page})=>{
   if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype||Object.keys(criteria).some(k=>!['search','status','positionCode'].includes(k)))invalid('INVALID_STAFF_DIRECTORY_CRITERIA');
   if(criteria.search!==undefined&&criteria.search!==null&&(typeof criteria.search!=='string'||criteria.search.length>120))invalid('INVALID_STAFF_SEARCH');
   const search=criteria.search==null?null:criteria.search.trim()||null;
   const status=criteria.status??'active';
   if(!['active','inactive','all'].includes(status))invalid('INVALID_STAFF_STATUS');
   const position=criteria.positionCode==null?null:criteria.positionCode;
   if(position!==null&&(typeof position!=='string'||position.length>80))invalid('INVALID_STAFF_POSITION');
   const cursor=page.cursor;
   let cursorId=null;
   if(cursor!==null){try{const v=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));if(Buffer.from(JSON.stringify(v),'utf8').toString('base64url')!==cursor||!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).join(',')!=='id'||!UUID.test(v.id))throw new Error();cursorId=v.id;}catch{invalid('INVALID_STAFF_CURSOR');}}
   const result=await client.query(
    'SELECT s.id::text AS id,s.full_name,s.phone,s.mobile,s.position_code,s.status,s.start_date_jalali::text AS start_date_jalali,s.end_date_jalali::text AS end_date_jalali,s.notes,s.created_at_utc,s.updated_at_utc FROM dr.staff_members s WHERE ($1::boolean OR EXISTS (SELECT 1 FROM dr.user_staff_scope_grants ss WHERE ss.user_id=$2::uuid AND ss.staff_id=s.id) OR ((s.position_code ILIKE \'%doctor%\' OR s.position_code ILIKE \'%dentist%\' OR s.position_code ILIKE \'%دکتر%\' OR s.position_code ILIKE \'%پزشک%\') AND EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id=$2::uuid AND ds.doctor_staff_id=s.id))) AND ($3::text=\'all\' OR s.status=$3) AND ($4::text IS NULL OR s.position_code=$4) AND ($5::text IS NULL OR s.full_name ILIKE \'%\'||$5||\'%\' OR s.phone ILIKE \'%\'||$5||\'%\' OR s.mobile ILIKE \'%\'||$5||\'%\' ) AND ($6::uuid IS NULL OR s.id>$6::uuid) ORDER BY s.id LIMIT $7',
    [actor?.isManager===true,actor?.userId??null,status,position,search,cursorId,page.limit+1]);
   const rows=result.rows.slice(0,page.limit);
   return {items:rows.map(r=>({staffId:r.id,fullName:r.full_name,phone:r.phone,mobile:r.mobile,positionCode:r.position_code,status:r.status,startDateJalali:r.start_date_jalali,endDateJalali:r.end_date_jalali,notes:r.notes,createdAtUtc:r.created_at_utc,updatedAtUtc:r.updated_at_utc})),nextCursor:result.rows.length>page.limit&&rows.length?Buffer.from(JSON.stringify({id:rows.at(-1).id}),'utf8').toString('base64url'):null};
  },
 }));
 return registry;
}
