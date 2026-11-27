import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { hasAnyStaffResourceScope, hasStaffResourceScope } from '../security/resource-scope.mjs';
import { normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code,status=400){throw new CommandAuthorizationError(code,status);}
function object(value){if(!value||typeof value!=='object'||Array.isArray(value)||Object.getPrototypeOf(value)!==Object.prototype)fail('INVALID_STAFF_PAYLOAD');}
function clean(value,max,code,{required=false}={}) {
  if(value==null&&!required)return null;
  if(typeof value!=='string'||value.trim().length>(max)|| (required&&!value.trim()))fail(code);
  const result=value.trim();
  if(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(result))fail(code);
  return result||null;
}
function date(value,code){if(value==null)return null;try{return normalizeJalaliDateInput(value);}catch{fail(code);}}
function nationalId(value){
  if(value==null||value==='')return null;
  const digits=String(value).trim().replace(/[۰-۹]/g,d=>String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d))).replace(/[٠-٩]/g,d=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  if(!/^\d{10}$/.test(digits)||/^([0-9])\1{9}$/.test(digits))fail('INVALID_STAFF_NATIONAL_ID');
  const sum=[...digits.slice(0,9)].reduce((n,d,i)=>n+Number(d)*(10-i),0);
  const rem=sum%11,check=Number(digits[9]);
  if((rem<2&&check!==rem)||(rem>=2&&check!==11-rem))fail('INVALID_STAFF_NATIONAL_ID');
  return digits;
}
async function executeStaffDirectoryOperation({client,actor,payload}){
      object(payload);
      if(!['create','update','deactivate','reactivate'].includes(payload.operation))fail('INVALID_STAFF_OPERATION');
      if(payload.operation!=='create'){
        if(typeof payload.staffId!=='string'||!UUID.test(payload.staffId))fail('INVALID_STAFF_ID');
        if(!(await hasStaffResourceScope(client,actor,payload.staffId)))fail('RESOURCE_SCOPE_DENIED',403);
      }
      if(payload.operation==='create'){
        if(Object.keys(payload).some(k=>!['operation','fullName','nationalId','phone','mobile','positionCode','startDateJalali','notes'].includes(k)))fail('UNEXPECTED_STAFF_FIELD');
        const fullName=clean(payload.fullName,160,'INVALID_STAFF_NAME',{required:true});
        const position=clean(payload.positionCode,80,'INVALID_STAFF_POSITION',{required:true});
        const nid=nationalId(payload.nationalId);
        const phone=clean(payload.phone,80,'INVALID_STAFF_PHONE');
        const mobile=clean(payload.mobile,80,'INVALID_STAFF_MOBILE');
        const start=date(payload.startDateJalali,'INVALID_STAFF_START_DATE');
        const notes=clean(payload.notes,4000,'INVALID_STAFF_NOTES');
        if(nid){
          const duplicate=await client.query('SELECT id FROM dr.staff_members WHERE national_id_normalized=$1 FOR UPDATE',[nid]);
          if(duplicate.rowCount)fail('DUPLICATE_STAFF_NATIONAL_ID',409);
        }
        const staffId=randomUUID();
        await client.query(
          'INSERT INTO dr.staff_members (id,full_name,national_id_normalized,phone,mobile,position_code,status,start_date_jalali,notes,created_by_user_id,updated_at_utc) VALUES ($1::uuid,$2,$3,$4,$5,$6,\'active\',$7::dr.jalali_date,$8,$9::uuid,clock_timestamp())',
          [staffId,fullName,nid,phone,mobile,position,start,notes,actor.userId],
        );
        return {entityId:staffId,fullName,positionCode:position,status:'active'};
      }
      if(typeof payload.staffId!=='string'||!UUID.test(payload.staffId))fail('INVALID_STAFF_ID');
      if(payload.operation==='deactivate'||payload.operation==='reactivate'){
        if(Object.keys(payload).some(k=>!['operation','staffId'].includes(k)))fail('UNEXPECTED_STAFF_FIELD');
        const status=payload.operation==='deactivate'?'inactive':'active';
        const result=await client.query('UPDATE dr.staff_members SET status=$2,updated_at_utc=clock_timestamp() WHERE id=$1::uuid RETURNING id::text AS id,full_name,status',[payload.staffId,status]);
        if(result.rowCount!==1)fail('STAFF_NOT_FOUND',404);
        return {entityId:result.rows[0].id,fullName:result.rows[0].full_name,status:result.rows[0].status};
      }
      const allowed=['operation','staffId','fullName','phone','mobile','positionCode','startDateJalali','endDateJalali','notes'];
      if(Object.keys(payload).some(k=>!allowed.includes(k)))fail('UNEXPECTED_STAFF_FIELD');
      const fields=[],values=[payload.staffId];
      const add=(column,value,cast='')=>{values.push(value);fields.push(column+'=$'+values.length+cast);};
      if(Object.hasOwn(payload,'fullName'))add('full_name',clean(payload.fullName,160,'INVALID_STAFF_NAME',{required:true}));
      if(Object.hasOwn(payload,'phone'))add('phone',clean(payload.phone,80,'INVALID_STAFF_PHONE'));
      if(Object.hasOwn(payload,'mobile'))add('mobile',clean(payload.mobile,80,'INVALID_STAFF_MOBILE'));
      if(Object.hasOwn(payload,'positionCode'))add('position_code',clean(payload.positionCode,80,'INVALID_STAFF_POSITION',{required:true}));
      if(Object.hasOwn(payload,'startDateJalali'))add('start_date_jalali',date(payload.startDateJalali,'INVALID_STAFF_START_DATE'),'::dr.jalali_date');
      if(Object.hasOwn(payload,'endDateJalali'))add('end_date_jalali',date(payload.endDateJalali,'INVALID_STAFF_END_DATE'),'::dr.jalali_date');
      if(Object.hasOwn(payload,'notes'))add('notes',clean(payload.notes,4000,'INVALID_STAFF_NOTES'));
      if(!fields.length)fail('EMPTY_STAFF_UPDATE');
      const result=await client.query('UPDATE dr.staff_members SET '+fields.join(',')+',updated_at_utc=clock_timestamp() WHERE id=$1::uuid RETURNING id::text AS id,full_name,position_code,status',[...values]);
      if(result.rowCount!==1)fail('STAFF_NOT_FOUND',404);
      return {entityId:result.rows[0].id,fullName:result.rows[0].full_name,positionCode:result.rows[0].position_code,status:result.rows[0].status};
}

export function registerStaffDirectoryCommand(registry){
  if(!(registry instanceof Map))throw new TypeError('A Map command registry is required.');
  const definitions = [
    ['staff.profile.create', ['create'], async ({ actor }) => actor?.isManager===true],
    ['staff.profile.edit', ['update'], async ({ client, actor }) => hasAnyStaffResourceScope(client,actor)],
    ['staff.profile.deactivate', ['deactivate', 'reactivate'], async ({ client, actor }) => hasAnyStaffResourceScope(client,actor)],
  ];
  for(const [id, allowedOperations, assertScope] of definitions){
    if(registry.has(id))throw new TypeError('Staff directory command registry collision: '+id);
    registry.set(id,Object.freeze({
      permissionId:id,entityType:'staff_member',resource:'staff_directory',maxExecutionMs:7000,
      assertScope,
      operation:async(context)=>{
        object(context?.payload);
        if(!allowedOperations.includes(context.payload.operation))fail('STAFF_OPERATION_PERMISSION_MISMATCH',403);
        return executeStaffDirectoryOperation(context);
      },
    }));
  }
  return registry;
}
