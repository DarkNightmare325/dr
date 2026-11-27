import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasAnyPatientOrDoctorResourceScope, hasDoctorResourceScope } from '../security/resource-scope.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code){throw new QueryAuthorizationError(code,400);}
function date(value,code){
  if(typeof value!=='string'||value.length>24)fail(code);
  try{return normalizeJalaliDateInput(value);}catch{fail(code);}
}
function range(criteria,keys,maxDays,errorPrefix){
  if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype
    ||Object.keys(criteria).some(key=>!keys.includes(key)))fail(errorPrefix+'_CRITERIA');
  const from=date(criteria.fromDateJalali,errorPrefix+'_FROM_DATE');
  const to=date(criteria.toDateJalali,errorPrefix+'_TO_DATE');
  const fromGregorian=jalaliToGregorianIsoDate(from),toGregorian=jalaliToGregorianIsoDate(to);
  const span=(Date.parse(toGregorian+'T00:00:00Z')-Date.parse(fromGregorian+'T00:00:00Z'))/86400000;
  if(span<0)fail(errorPrefix+'_DATE_RANGE');
  if(span>maxDays)fail(errorPrefix+'_DATE_RANGE_TOO_LARGE');
  const doctorStaffId=criteria.doctorStaffId??null;
  if(doctorStaffId!==null&&(typeof doctorStaffId!=='string'||!UUID.test(doctorStaffId)))fail('INVALID_DASHBOARD_DOCTOR_ID');
  return {from,to,fromGregorian,toGregorian,doctorStaffId};
}
function normalizeAppointmentCriteria(criteria){
  return range(criteria,['fromDateJalali','toDateJalali','doctorStaffId'],62,'DASHBOARD_APPOINTMENT');
}
function normalizeTreatmentCriteria(criteria){
  return range(criteria,['fromDateJalali','toDateJalali','doctorStaffId'],367,'DASHBOARD_TREATMENT');
}

export function registerDashboardQueries(registry){
  const appointmentId='dashboard.appointment_counts.view';
  if(!(registry instanceof Map)||registry.has(appointmentId))throw new TypeError('Dashboard appointment-count query collision.');
  registry.set(appointmentId,Object.freeze({
    permissionId:appointmentId,resource:'dashboard',maxExecutionMs:5000,
    assertScope:async({client,actor,criteria})=>{
      if(actor?.isManager===true)return true;
      const f=normalizeAppointmentCriteria(criteria);
      return f.doctorStaffId
        ? hasDoctorResourceScope(client,actor,f.doctorStaffId)
        : hasAnyPatientOrDoctorResourceScope(client,actor);
    },
    query:async({client,actor,criteria})=>{
      const f=normalizeAppointmentCriteria(criteria);
      const result=await client.query(
        'SELECT count(*)::integer AS total_count,'+
        "count(*) FILTER (WHERE a.status='scheduled')::integer AS scheduled_count,"+
        "count(*) FILTER (WHERE a.status='confirmed')::integer AS confirmed_count,"+
        "count(*) FILTER (WHERE a.status='arrived')::integer AS arrived_count,"+
        "count(*) FILTER (WHERE a.status='completed')::integer AS completed_count,"+
        "count(*) FILTER (WHERE a.status='cancelled')::integer AS cancelled_count,"+
        "count(*) FILTER (WHERE a.status='no_show')::integer AS no_show_count,"+
        'count(*) FILTER (WHERE a.patient_id IS NULL)::integer AS prospect_count,'+
        'count(DISTINCT a.patient_id)::integer AS linked_patient_count '+
        'FROM dr.appointments a '+
        'WHERE a.appointment_date_gregorian BETWEEN $1::date AND $2::date '+
        'AND a.archived_at_utc IS NULL AND ($3::uuid IS NULL OR a.doctor_staff_id=$3::uuid) '+
        'AND ($4::boolean OR EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds '+
        'WHERE ds.user_id=$5::uuid AND ds.doctor_staff_id=a.doctor_staff_id) '+
        'OR (a.patient_id IS NOT NULL AND (EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps '+
        'WHERE ps.user_id=$5::uuid AND ps.patient_id=a.patient_id) OR EXISTS ('+
        'SELECT 1 FROM dr.patients scoped_patient JOIN dr.user_doctor_scope_grants pds '+
        'ON pds.doctor_staff_id=scoped_patient.primary_doctor_id WHERE scoped_patient.id=a.patient_id AND pds.user_id=$5::uuid))))',
        [f.fromGregorian,f.toGregorian,f.doctorStaffId,actor?.isManager===true,actor?.userId??null],
      );
      const row=result.rows[0];
      return {
        fromDateJalali:f.from,toDateJalali:f.to,doctorStaffId:f.doctorStaffId,
        totalCount:row.total_count,scheduledCount:row.scheduled_count,
        confirmedCount:row.confirmed_count,arrivedCount:row.arrived_count,
        completedCount:row.completed_count,cancelledCount:row.cancelled_count,
        noShowCount:row.no_show_count,prospectCount:row.prospect_count,
        linkedPatientCount:row.linked_patient_count,
      };
    },
  }));

  const treatmentId='dashboard.treatment_counts.view';
  if(registry.has(treatmentId))throw new TypeError('Dashboard treatment-count query collision.');
  registry.set(treatmentId,Object.freeze({
    permissionId:treatmentId,resource:'dashboard',maxExecutionMs:6000,
    assertScope:async({client,actor,criteria})=>{
      if(actor?.isManager===true)return true;
      const f=normalizeTreatmentCriteria(criteria);
      return f.doctorStaffId
        ? hasDoctorResourceScope(client,actor,f.doctorStaffId)
        : hasAnyPatientOrDoctorResourceScope(client,actor);
    },
    query:async({client,actor,criteria})=>{
      const f=normalizeTreatmentCriteria(criteria);
      const result=await client.query(
        'SELECT count(*)::integer AS total_count,'+
        "count(*) FILTER (WHERE t.treatment_mode<>'D')::integer AS ordinary_count,"+
        "count(*) FILTER (WHERE t.treatment_mode='D')::integer AS insurance_only_count,"+
        'count(DISTINCT t.patient_id)::integer AS patient_count,'+
        'count(DISTINCT t.doctor_staff_id)::integer AS doctor_count '+
        'FROM dr.treatment_events t '+
        'WHERE t.status=\'performed\' AND t.service_date_gregorian BETWEEN $1::date AND $2::date '+
        'AND ($3::uuid IS NULL OR t.doctor_staff_id=$3::uuid) '+
        'AND ($4::boolean OR (t.treatment_mode<>\'D\' AND t.hidden_from_reception=FALSE AND ( '+
        'EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds '+
        'WHERE ds.user_id=$5::uuid AND ds.doctor_staff_id=t.doctor_staff_id) OR ( '+
        'EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps WHERE ps.user_id=$5::uuid AND ps.patient_id=t.patient_id) '+
        'OR EXISTS (SELECT 1 FROM dr.patients p JOIN dr.user_doctor_scope_grants pds '+
        'ON pds.doctor_staff_id=p.primary_doctor_id WHERE p.id=t.patient_id AND pds.user_id=$5::uuid))))',
        [f.fromGregorian,f.toGregorian,f.doctorStaffId,actor?.isManager===true,actor?.userId??null],
      );
      const row=result.rows[0];
      return {
        fromDateJalali:f.from,toDateJalali:f.to,doctorStaffId:f.doctorStaffId,
        totalCount:row.total_count,ordinaryCount:row.ordinary_count,
        insuranceOnlyCount:row.insurance_only_count,patientCount:row.patient_count,
        doctorCount:row.doctor_count,
      };
    },
  }));

  const inventoryId='dashboard.inventory_summary.view';
  if(registry.has(inventoryId))throw new TypeError('Dashboard inventory-summary query collision.');
  registry.set(inventoryId,Object.freeze({
    permissionId:inventoryId,resource:'dashboard',maxExecutionMs:4000,assertScope:async()=>true,
    query:async({client,criteria})=>{
      if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.keys(criteria).length)fail('INVALID_DASHBOARD_INVENTORY_CRITERIA');
      const result=await client.query(
        'SELECT count(*) FILTER (WHERE i.is_active=TRUE)::integer AS active_item_count,'+
        'count(*) FILTER (WHERE i.is_active=FALSE)::integer AS inactive_item_count,'+
        'count(*) FILTER (WHERE i.is_active=TRUE AND COALESCE(b.current_quantity,0)<=i.reorder_threshold)::integer AS low_stock_item_count,'+
        'count(*) FILTER (WHERE i.is_active=TRUE AND COALESCE(b.current_quantity,0)=0)::integer AS out_of_stock_item_count '+
        'FROM dr.inventory_items i LEFT JOIN dr.inventory_balance_projections b ON b.item_id=i.id',
      );
      const row=result.rows[0];
      return {
        activeItemCount:row.active_item_count,inactiveItemCount:row.inactive_item_count,
        lowStockItemCount:row.low_stock_item_count,outOfStockItemCount:row.out_of_stock_item_count,
      };
    },
  }));
  return registry;
}
