import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { acquireUserPermissionSetExclusiveTransactionLock } from '../security/permission-set-lock.mjs';

const COMMAND_ID = 'user.role_preset.apply';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PRESETS = Object.freeze({
  receptionist: Object.freeze([
    'patient.directory.search','patient.profile.view','patient.profile.create',
    'patient.balance.view','appointment.schedule.view','appointment.create',
    'appointment.edit','appointment.cancel','payment.receipts.view_patient',
    'payment.receipt.create','installment.patient.view','installment.payment.record',
  ]),
  doctor: Object.freeze([
    'patient.directory.search','patient.profile.view','patient.medical_history.view',
    'patient.dental_chart.view','patient.dental_chart.edit','appointment.schedule.view',
    'treatment.patient_history.view','treatment.create','treatment.clinical.edit',
    'payroll.doctor_commission.view',
  ]),
  assistant: Object.freeze([
    'patient.directory.search','patient.profile.view','patient.medical_history.view',
    'patient.dental_chart.view','appointment.schedule.view','shift.roster.view',
  ]),
  insurance_manager: Object.freeze([
    'patient.directory.search','patient.profile.view','patient.referral.view',
    'patient.referral.create','patient.referral.edit','insurance.directory.view',
    'insurance.tariff.view','insurance.claims.view','insurance.claim.batch.submit',
    'insurance.claim.review','insurance.claim.materials.update',
    'insurance.receipt.reconciliation.view',
  ]),
  accountant: Object.freeze([
    'payment.register.view_today','payment.history.view_all','payment.receipts.view_patient',
    'installment.register.view_all','accounting.summary.view','accounting.ledger.view',
    'accounting.data.export','expense.register.view','expense.create',
    'payroll.employee.view','payroll.employee_payment.record','payroll.doctor_commission.view',
    'report.period_financials.view','report.expenses.view','report.insurance_receipts.view',
  ]),
  tech_admin: Object.freeze([
    'clinic.feature_lock.view','clinic.feature_lock.change','clinic.identity.edit',
    'clinic.options.add','clinic.options.edit','dashboard.backup_status.view',
  ]),
});
const MAX_BIGINT = 9_223_372_036_854_775_807n;

function fail(code,status=400){throw new CommandAuthorizationError(code,status);}
function parsePayload(payload){
  if(!payload||typeof payload!=='object'||Array.isArray(payload)||Object.getPrototypeOf(payload)!==Object.prototype)fail('INVALID_ROLE_PRESET_PAYLOAD');
  const allowed=['targetUserId','presetId','mode','expectedGrantVersion','reason'];
  for(const key of Object.keys(payload))if(!allowed.includes(key))fail('UNEXPECTED_ROLE_PRESET_FIELD');
  if(typeof payload.targetUserId!=='string'||!UUID.test(payload.targetUserId))fail('INVALID_TARGET_USER_ID');
  if(!Object.hasOwn(PRESETS,payload.presetId))fail('INVALID_ROLE_PRESET');
  if(!['preview','replace','add'].includes(payload.mode))fail('INVALID_ROLE_PRESET_MODE');
  if(typeof payload.expectedGrantVersion!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(payload.expectedGrantVersion)||BigInt(payload.expectedGrantVersion)>MAX_BIGINT)fail('INVALID_EXPECTED_GRANT_VERSION');
  if(typeof payload.reason!=='string')fail('ROLE_PRESET_REASON_REQUIRED');
  const reason=payload.reason.normalize('NFC').trim();
  if(reason.length<8||reason.length>600||/[\u0000-\u001f\u007f]/.test(reason))fail('INVALID_ROLE_PRESET_REASON');
  return {targetUserId:payload.targetUserId.toLowerCase(),presetId:payload.presetId,mode:payload.mode,expectedGrantVersion:payload.expectedGrantVersion,reason};
}
async function applyPreset({client,actor,payload}){
  const value=parsePayload(payload);
  const target=await client.query('SELECT user_id::text AS user_id,is_manager FROM dr.users WHERE user_id=$1::uuid FOR UPDATE',[value.targetUserId]);
  if(target.rowCount!==1)fail('USER_NOT_FOUND',404);
  if(target.rows[0].is_manager===true)fail('MANAGER_GRANTS_ARE_IMPLICIT',409);
  await acquireUserPermissionSetExclusiveTransactionLock(client,value.targetUserId);
  const version=await client.query('SELECT grant_set_version::text AS version FROM dr.user_permission_set_versions WHERE user_id=$1::uuid',[value.targetUserId]);
  if(version.rowCount!==1)fail('PERMISSION_SET_STATE_MISSING',500);
  if(version.rows[0].version!==value.expectedGrantVersion)fail('PERMISSION_SET_VERSION_CONFLICT',409);
  const current=await client.query('SELECT permission_id FROM dr.user_permission_grants WHERE user_id=$1::uuid ORDER BY permission_id',[value.targetUserId]);
  const before=current.rows.map(row=>row.permission_id);
  const desired=new Set(PRESETS[value.presetId]);
  if(value.mode==='add')for(const id of before)desired.add(id);
  const after=[...desired].sort();
  const beforeSet=new Set(before),afterSet=new Set(after);
  const grantIds=after.filter(id=>!beforeSet.has(id));
  const revokeIds=before.filter(id=>!afterSet.has(id));
  const catalogue=await client.query('SELECT permission_id,assignable FROM dr.permission_catalogue WHERE permission_id=ANY($1::text[]) ORDER BY permission_id',[after]);
  const cataloguedIds=catalogue.rows.map(row=>row.permission_id).sort();
  if(catalogue.rowCount!==after.length
    || catalogue.rows.some(row=>row.assignable!==true)
    || cataloguedIds.length!==after.length
    || cataloguedIds.some((id,index)=>id!==after[index])) {
    fail('ROLE_PRESET_CONTAINS_UNASSIGNABLE_PERMISSION',500);
  }
  if(value.mode==='preview')return {result:{entityId:value.targetUserId,presetId:value.presetId,mode:'preview',grantVersion:version.rows[0].version,grantedPermissionIds:grantIds,revokedPermissionIds:revokeIds},auditDetails:{presetId:value.presetId,mode:'preview',grantVersion:version.rows[0].version,grantedPermissionIds:grantIds,revokedPermissionIds:revokeIds,previewOnly:true}};
  if(grantIds.length===0&&revokeIds.length===0)fail('ROLE_PRESET_NO_CHANGE',409);
  if(revokeIds.length)await client.query('DELETE FROM dr.user_permission_grants WHERE user_id=$1::uuid AND permission_id=ANY($2::text[])',[value.targetUserId,revokeIds]);
  if(grantIds.length)await client.query(
    'INSERT INTO dr.user_permission_grants(user_id,permission_id,granted_by_user_id) SELECT $1::uuid,x.permission_id,$3::uuid FROM unnest($2::text[]) AS x(permission_id) ON CONFLICT(user_id,permission_id) DO NOTHING',
    [value.targetUserId,grantIds,actor.userId]);
  const updated=await client.query('SELECT grant_set_version::text AS version FROM dr.user_permission_set_versions WHERE user_id=$1::uuid',[value.targetUserId]);
  return {
    result:{entityId:value.targetUserId,presetId:value.presetId,mode:value.mode,grantVersion:updated.rows[0].version,grantedPermissionIds:grantIds,revokedPermissionIds:revokeIds},
    auditDetails:{reason:value.reason,presetId:value.presetId,mode:value.mode,grantVersionBefore:value.expectedGrantVersion,grantVersionAfter:updated.rows[0].version,grantedPermissionIds:grantIds,revokedPermissionIds:revokeIds,exactBeforeAfterDiff:true},
  };
}
export function registerUserRolePresetCommand(registry){
  if(!(registry instanceof Map)||registry.has(COMMAND_ID))throw new TypeError('A command registry without role-preset apply is required.');
  registry.set(COMMAND_ID,Object.freeze({permissionId:COMMAND_ID,entityType:'user',resource:'user_permission_set',maxExecutionMs:10000,assertScope:async({actor})=>actor?.isManager===true,operation:applyPreset}));
  return registry;
}
export function listAssignableRolePresets(){
  return Object.entries(PRESETS).map(([id,permissionIds])=>({id,permissionIds:[...permissionIds]}));
}
