import { getCurrentJalaliDate, normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { QueryAuthorizationError } from '../security/query-authorization.mjs';
function fail(code,status=400){throw new QueryAuthorizationError(code,status);}
export function registerWorkdayDateQuery(registry,{clock=()=>new Date()}={}){
 const id='workday.date.view'; if(!(registry instanceof Map)||registry.has(id))throw new TypeError('Workday query registry collision.');
 registry.set(id,Object.freeze({
  permissionId:id,resource:'workday',maxExecutionMs:5000,
  assertScope:async({actor})=>actor?.isManager===true,
  query:async({client,criteria={}})=>{
   if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype||Object.keys(criteria).some(k=>k!=='dateJalali'))fail('INVALID_WORKDAY_QUERY');
   const clinic=await client.query('SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE');
   if(clinic.rowCount!==1||typeof clinic.rows[0].time_zone!=='string'||!clinic.rows[0].time_zone.trim())fail('CLINIC_TIME_ZONE_UNAVAILABLE',500);
   const now=clock();if(!(now instanceof Date)||Number.isNaN(now.getTime()))fail('WORKDAY_CLOCK_UNAVAILABLE',500);
   let today;try{today=getCurrentJalaliDate({timeZone:clinic.rows[0].time_zone,now});}catch{fail('CLINIC_TIME_ZONE_UNAVAILABLE',500);}
   let dateJalali;try{dateJalali=criteria.dateJalali==null||criteria.dateJalali===''?today:normalizeJalaliDateInput(criteria.dateJalali);}catch{fail('INVALID_WORKDAY_DATE');}
   if(dateJalali>today)fail('WORKDAY_DATE_IN_FUTURE',409);
   const dayResult=await client.query('SELECT id::text AS id,business_date_jalali::text AS business_date_jalali,state,opened_local_time::text AS opened_local_time,opened_at_utc,closed_local_time::text AS closed_local_time,closed_at_utc,closed_by_label_snapshot,reopened_by_user_id IS NOT NULL AS was_reopened,reopen_reason FROM dr.work_days WHERE business_date_jalali=$1::dr.jalali_date',[dateJalali]);
   if(dayResult.rowCount===0)return{businessDateJalali:dateJalali,isCurrentDate:dateJalali===today,state:'not_started',latestSnapshotVersion:null,totals:[],events:[]};
   if(dayResult.rowCount!==1)fail('WORKDAY_STATE_CORRUPT',500);
   const day=dayResult.rows[0];
   const latest=await client.query('SELECT COALESCE(MAX(snapshot_version),0)::integer AS latest_version FROM dr.workday_close_totals WHERE work_day_id=$1::uuid',[day.id]);
   const version=Number(latest.rows[0]?.latest_version??0);
   const totals=version>0?await client.query('SELECT total_code,amount_rial::text AS amount_rial,record_count::text AS record_count,quantity_value::text AS quantity_value,captured_at_utc FROM dr.workday_close_totals WHERE work_day_id=$1::uuid AND snapshot_version=$2::integer ORDER BY total_code',[day.id,version]):{rows:[]};
   const events=await client.query('SELECT event_kind,previous_state,new_state,actor_label_snapshot,business_date_jalali::text AS business_date_jalali,local_time::text AS local_time,occurred_at_utc,reason,snapshot_version FROM dr.workday_events WHERE work_day_id=$1::uuid ORDER BY occurred_at_utc DESC,id DESC LIMIT 20',[day.id]);
   return{workdayId:day.id,businessDateJalali:day.business_date_jalali,isCurrentDate:dateJalali===today,state:day.state,openedLocalTime:day.opened_local_time,openedAtUtc:day.opened_at_utc,closedLocalTime:day.closed_local_time,closedAtUtc:day.closed_at_utc,closedByLabel:day.closed_by_label_snapshot,wasReopened:day.was_reopened===true,reopenReason:day.reopen_reason,latestSnapshotVersion:version>0?version:null,totals:(totals.rows||[]).map(r=>({totalCode:r.total_code,amountRial:r.amount_rial==null?null:String(r.amount_rial),recordCount:r.record_count==null?null:String(r.record_count),quantity:r.quantity_value==null?null:String(r.quantity_value),capturedAtUtc:r.captured_at_utc})),events:(events.rows||[]).map(r=>({kind:r.event_kind,previousState:r.previous_state,newState:r.new_state,actorLabel:r.actor_label_snapshot,businessDateJalali:r.business_date_jalali,localTime:r.local_time,occurredAtUtc:r.occurred_at_utc,reason:r.reason,snapshotVersion:r.snapshot_version}))};
  }
 }));
 return registry;
}
