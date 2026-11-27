import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { acquireUserPermissionSetSharedTransactionLock } from '../security/permission-set-lock.mjs';
const QUERY_ID='user.permissions.view';
const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function normalizeCriteria(criteria) {
  if(!criteria||typeof criteria!=='object'||Array.isArray(criteria)||Object.getPrototypeOf(criteria)!==Object.prototype) throw new QueryAuthorizationError('QUERY_CRITERIA_OBJECT_REQUIRED',400);
  for(const key of Object.keys(criteria)) if(key!=='targetUserId') throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA',400);
  if(typeof criteria.targetUserId!=='string'||!UUID_PATTERN.test(criteria.targetUserId)) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA',400);
  return criteria.targetUserId.toLowerCase();
}
function encodeCursor(permissionId){return Buffer.from(JSON.stringify({version:1,permissionId}),'utf8').toString('base64url');}
function decodeCursor(value){
  if(value===null)return null; let decoded;
  try{const json=Buffer.from(value,'base64url').toString('utf8');decoded=JSON.parse(json);if(Buffer.from(json,'utf8').toString('base64url')!==value)throw new Error('Non-canonical cursor');}
  catch{throw new QueryAuthorizationError('INVALID_QUERY_CURSOR',400);}
  if(!decoded||typeof decoded!=='object'||Array.isArray(decoded)||Object.keys(decoded).sort().join(',')!=='permissionId,version'||decoded.version!==1||typeof decoded.permissionId!=='string'||!/^[a-z][a-z0-9_]*(?:[.][a-z0-9_]+)*$/.test(decoded.permissionId)) throw new QueryAuthorizationError('INVALID_QUERY_CURSOR',400);
  return decoded.permissionId;
}
export function registerUserPermissionViewQuery(registry){
  if(!(registry instanceof Map)||registry.has(QUERY_ID))throw new TypeError('A query registry without user-permission view is required.');
  registry.set(QUERY_ID,Object.freeze({permissionId:QUERY_ID,resource:'user_permission_set',maxExecutionMs:5000,assertScope:async({actor})=>actor?.isManager===true,
    query:async({client,criteria,page})=>{
      const targetUserId=normalizeCriteria(criteria);
      await acquireUserPermissionSetSharedTransactionLock(client,targetUserId);
      const target=await client.query('SELECT is_manager FROM dr.users WHERE user_id = $1::uuid',[targetUserId]);
      if(target.rowCount!==1)throw new QueryAuthorizationError('USER_NOT_FOUND',404);
      if(target.rows[0].is_manager===true)throw new QueryAuthorizationError('MANAGER_GRANTS_ARE_IMPLICIT',409);
      const cursor=decodeCursor(page.cursor);
      const scopeVersionResult=await client.query('SELECT scope_set_version::text AS scope_version FROM dr.user_resource_scope_set_versions WHERE user_id=$1::uuid',[targetUserId]);
      if(scopeVersionResult.rowCount!==1)throw new QueryAuthorizationError('RESOURCE_SCOPE_STATE_MISSING',500);
      const patientScopes=await client.query('SELECT patient_id::text AS scope_id FROM dr.user_patient_scope_grants WHERE user_id=$1::uuid ORDER BY patient_id LIMIT 201',[targetUserId]);
      const doctorScopes=await client.query('SELECT doctor_staff_id::text AS scope_id FROM dr.user_doctor_scope_grants WHERE user_id=$1::uuid ORDER BY doctor_staff_id LIMIT 201',[targetUserId]);
      const insurerScopes=await client.query('SELECT insurer_id::text AS scope_id FROM dr.user_insurer_scope_grants WHERE user_id=$1::uuid ORDER BY insurer_id LIMIT 201',[targetUserId]);
      const staffScopes=await client.query('SELECT staff_id::text AS scope_id FROM dr.user_staff_scope_grants WHERE user_id=$1::uuid ORDER BY staff_id LIMIT 201',[targetUserId]);
      const result=await client.query(
        'SELECT p.permission_id,p.description,p.assignable,(g.permission_id IS NOT NULL) AS is_granted,'+
        'v.grant_set_version::text AS grant_version,g.granted_at::text AS granted_at,g.granted_by_user_id::text AS granted_by_user_id '+
        'FROM dr.permission_catalogue p CROSS JOIN dr.user_permission_set_versions v '+
        'LEFT JOIN dr.user_permission_grants g ON g.user_id=v.user_id AND g.permission_id=p.permission_id '+
        'WHERE v.user_id=$1::uuid AND ($2::text IS NULL OR p.permission_id>$2) ORDER BY p.permission_id ASC LIMIT $3',
        [targetUserId,cursor,page.limit+1]);
      const more=result.rows.length>page.limit, visible=result.rows.slice(0,page.limit);
      return {
        items:visible.map(row=>({permissionId:row.permission_id,description:row.description,assignable:row.assignable,isGranted:row.is_granted,grantVersion:row.grant_version,grantedAt:row.granted_at,grantedByUserId:row.granted_by_user_id})),
        nextCursor:more?encodeCursor(visible[visible.length-1].permission_id):null,
        meta:{
          scopeSetVersion:scopeVersionResult.rows[0].scope_version,
          patientIds:patientScopes.rows.slice(0,200).map(row=>row.scope_id), patientIdsTruncated:patientScopes.rowCount>200,
          doctorStaffIds:doctorScopes.rows.slice(0,200).map(row=>row.scope_id), doctorStaffIdsTruncated:doctorScopes.rowCount>200,
          insurerIds:insurerScopes.rows.slice(0,200).map(row=>row.scope_id), insurerIdsTruncated:insurerScopes.rowCount>200,
          staffIds:staffScopes.rows.slice(0,200).map(row=>row.scope_id), staffIdsTruncated:staffScopes.rowCount>200,
        },
      };
    }}));
  return registry;
}
