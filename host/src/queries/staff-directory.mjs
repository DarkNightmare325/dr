import { QueryAuthorizationError } from '../security/query-authorization.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code){throw new QueryAuthorizationError(code,400);}
export function registerStaffDirectoryQuery(registry){
 const id='staff.directory.view';
 if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Staff directory query registry collision.');
 registry.set(id,Object.freeze({
  permissionId:id,resource:'staff_directory',maxExecutionMs:5000,
  assertScope:async()=>true,
  query:async({client,criteria,page})=>{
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
    'SELECT id::text AS id,full_name,phone,mobile,position_code,status,start_date_jalali::text AS start_date_jalali,end_date_jalali::text AS end_date_jalali,notes,created_at_utc,updated_at_utc FROM dr.staff_members WHERE ($1::text=\'all\' OR status=$1) AND ($2::text IS NULL OR position_code=$2) AND ($3::text IS NULL OR full_name ILIKE \'%\'||$3||\'%\' OR phone ILIKE \'%\'||$3||\'%\' OR mobile ILIKE \'%\'||$3||\'%\') AND ($4::uuid IS NULL OR id>$4::uuid) ORDER BY id LIMIT $5',
    [status,position,search,cursorId,page.limit+1]);
   const rows=result.rows.slice(0,page.limit);
   return {items:rows.map(r=>({staffId:r.id,fullName:r.full_name,phone:r.phone,mobile:r.mobile,positionCode:r.position_code,status:r.status,startDateJalali:r.start_date_jalali,endDateJalali:r.end_date_jalali,notes:r.notes,createdAtUtc:r.created_at_utc,updatedAtUtc:r.updated_at_utc})),nextCursor:result.rows.length>page.limit&&rows.length?Buffer.from(JSON.stringify({id:rows.at(-1).id}),'utf8').toString('base64url'):null};
  },
 }));
 return registry;
}
