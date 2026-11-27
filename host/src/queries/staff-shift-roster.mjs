import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasAnyStaffResourceScope, hasStaffResourceScope } from '../security/resource-scope.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function invalid(code){throw new QueryAuthorizationError(code,400);}
function normalizeCriteria(criteria){
  if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype
    ||Object.keys(criteria).some((key)=>!['staffId','startDateJalali','endDateJalali','attendanceState'].includes(key)))invalid('INVALID_SHIFT_ROSTER_CRITERIA');
  let startDateJalali,endDateJalali;
  try{startDateJalali=normalizeJalaliDateInput(criteria.startDateJalali);endDateJalali=normalizeJalaliDateInput(criteria.endDateJalali);}
  catch{invalid('INVALID_SHIFT_ROSTER_DATE');}
  const startDateGregorian=jalaliToGregorianIsoDate(startDateJalali);
  const endDateGregorian=jalaliToGregorianIsoDate(endDateJalali);
  const days=(Date.parse(endDateGregorian+'T00:00:00Z')-Date.parse(startDateGregorian+'T00:00:00Z'))/86400000;
  if(days<0||days>366)invalid('SHIFT_ROSTER_RANGE_MUST_BE_WITHIN_367_DAYS');
  const staffId=criteria.staffId??null;
  if(staffId!==null&&(typeof staffId!=='string'||!UUID.test(staffId)))invalid('INVALID_SHIFT_STAFF_ID');
  const attendanceState=criteria.attendanceState??null;
  if(attendanceState!==null&&!['present','absent','late','leave','holiday'].includes(attendanceState))invalid('INVALID_SHIFT_ATTENDANCE_STATE');
  return {staffId,startDateJalali,endDateJalali,startDateGregorian,endDateGregorian,attendanceState};
}
function decodeCursor(value){
  if(value===null)return null;
  try{
    const json=Buffer.from(value,'base64url').toString('utf8');const cursor=JSON.parse(json);
    if(Buffer.from(json,'utf8').toString('base64url')!==value||!cursor||typeof cursor!=='object'||Array.isArray(cursor)
      ||Object.keys(cursor).sort().join(',')!=='id,workDate'
      ||typeof cursor.workDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(cursor.workDate)
      ||typeof cursor.id!=='string'||!UUID.test(cursor.id))throw new Error();
    return cursor;
  }catch{invalid('INVALID_SHIFT_ROSTER_CURSOR');}
}
function encodeCursor(row){
  return Buffer.from(JSON.stringify({workDate:row.work_date_gregorian,id:row.shift_id}),'utf8').toString('base64url');
}
export function registerStaffShiftRosterQuery(registry){
  const id='shift.roster.view';
  if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Staff shift roster query registry collision.');
  registry.set(id,Object.freeze({
    permissionId:id,resource:'staff_shift_roster',maxExecutionMs:6000,
    assertScope:async({client,actor,criteria})=>{
      if(actor?.isManager===true)return true;
      const f=normalizeCriteria(criteria);
      return f.staffId?hasStaffResourceScope(client,actor,f.staffId):hasAnyStaffResourceScope(client,actor);
    },
    query:async({client,actor,criteria,page})=>{
      const f=normalizeCriteria(criteria);const cursor=decodeCursor(page.cursor);
      const result=await client.query(
        'SELECT sh.id::text AS shift_id,sh.staff_id::text AS staff_id,sh.staff_name_snapshot,'+
        'sh.work_date_jalali::text AS work_date_jalali,sh.work_date_gregorian::text AS work_date_gregorian,'+
        'sh.start_time_local::text AS start_time_local,sh.end_time_local::text AS end_time_local,'+
        'sh.attendance_state,sh.overtime_minutes::text AS overtime_minutes,sh.notes,sh.status,sh.created_at_utc,'+
        'COALESCE(json_agg(json_build_object(\'doctorStaffId\',d.doctor_staff_id::text,\'doctorName\',d.doctor_name_snapshot) '+
        'ORDER BY d.assignment_order) FILTER (WHERE d.doctor_staff_id IS NOT NULL),\'[]\'::json) AS doctors '+
        'FROM dr.staff_shifts sh LEFT JOIN dr.shift_doctor_assignments d ON d.shift_id=sh.id '+
        'WHERE sh.work_date_gregorian BETWEEN $1::date AND $2::date '+
        'AND ($3::uuid IS NULL OR sh.staff_id=$3::uuid) '+
        'AND ($4::text IS NULL OR sh.attendance_state=$4) '+
        'AND ($5::boolean OR EXISTS (SELECT 1 FROM dr.user_staff_scope_grants ss WHERE ss.user_id=$6::uuid AND ss.staff_id=sh.staff_id)) '+
        'AND NOT EXISTS (SELECT 1 FROM dr.staff_shift_void_events v WHERE v.shift_id=sh.id) '+
        'AND ($7::date IS NULL OR sh.work_date_gregorian<$7::date OR (sh.work_date_gregorian=$7::date AND sh.id<$8::uuid)) '+
        'GROUP BY sh.id ORDER BY sh.work_date_gregorian DESC,sh.id DESC LIMIT $9',
        [f.startDateGregorian,f.endDateGregorian,f.staffId,f.attendanceState,actor?.isManager===true,
          actor?.userId??null,cursor?.workDate??null,cursor?.id??null,page.limit+1],
      );
      const visible=result.rows.slice(0,page.limit);
      return {
        items:visible.map((row)=>({
          shiftId:row.shift_id,staffId:row.staff_id,staffName:row.staff_name_snapshot,
          workDateJalali:row.work_date_jalali,startTimeLocal:row.start_time_local,endTimeLocal:row.end_time_local,
          attendanceState:row.attendance_state,overtimeMinutes:row.overtime_minutes,notes:row.notes,
          status:row.status,createdAtUtc:row.created_at_utc,doctors:row.doctors,
        })),
        nextCursor:result.rows.length>page.limit&&visible.length?encodeCursor(visible[visible.length-1]):null,
      };
    },
  }));
  return registry;
}
