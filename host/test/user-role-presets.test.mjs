import test from 'node:test';
import assert from 'node:assert/strict';
import { registerUserRolePresetCommand, listAssignableRolePresets } from '../src/commands/user-role-presets.mjs';
const TARGET='00000000-0000-4000-8000-000000000002';
const MANAGER='00000000-0000-4000-8000-000000000001';
function command(){const r=new Map();registerUserRolePresetCommand(r);return r.get('user.role_preset.apply');}
test('only reviewed ordinary staff presets are exposed; Manager/internal presets are absent',()=>{
 const presets=listAssignableRolePresets();assert.deepEqual(presets.map(x=>x.id),['receptionist','doctor','assistant','insurance_manager','accountant','tech_admin']);
 for(const preset of presets)assert.equal(new Set(preset.permissionIds).size,preset.permissionIds.length);assert.equal(preset.permissionIds.includes('backup.status.view'),false);
});
test('role preset is fixed Manager-only authority',async()=>{
 const c=command();assert.equal(await c.assertScope({actor:{isManager:true}}),true);assert.equal(await c.assertScope({actor:{isManager:false}}),false);
});
test('replace mode computes exact before/after diff and grants only canonical assignable IDs',async()=>{
 const c=command(),calls=[];
 const client={async query(sql,values=[]){const q=String(sql).replace(/\s+/g,' ').trim();calls.push({q,values});
 if(q.includes('FROM dr.users WHERE'))return{rowCount:1,rows:[{user_id:TARGET,is_manager:false}]};
 if(q.includes('FROM dr.user_permission_set_versions'))return{rowCount:1,rows:[{version:'4'}]};
 if(q.startsWith('SELECT permission_id FROM dr.user_permission_grants'))return{rowCount:2,rows:[{permission_id:'patient.directory.search'},{permission_id:'expense.create'}]};
 if(q.startsWith('SELECT permission_id,assignable'))return{rowCount:12,rows:Array.from({length:12},(_,i)=>({permission_id:'p'+i,assignable:true}))};
 if(q.startsWith('DELETE FROM dr.user_permission_grants'))return{rowCount:1,rows:[]};
 if(q.startsWith('INSERT INTO dr.user_permission_grants'))return{rowCount:11,rows:[]};
 throw new Error('Unexpected SQL '+q);}};
 const out=await c.operation({client,actor:{userId:MANAGER},payload:{targetUserId:TARGET,presetId:'receptionist',mode:'replace',expectedGrantVersion:'4',reason:'تنظیم دسترسی اولیه منشی'}});
 assert.deepEqual(out.auditDetails.revokedPermissionIds,['expense.create']);
 assert.equal(out.auditDetails.exactBeforeAfterDiff,true);
 assert.equal(calls.some(x=>x.q.startsWith('INSERT INTO dr.user_permission_grants')),true);
});
test('preview returns the exact diff without writing any grants',async()=>{\n const c=command();const client={async query(sql){const q=String(sql);if(q.includes('FROM dr.users WHERE'))return{rowCount:1,rows:[{user_id:TARGET,is_manager:false}]};if(q.includes('FROM dr.user_permission_set_versions'))return{rowCount:1,rows:[{version:'2'}]};if(q.startsWith('SELECT permission_id FROM dr.user_permission_grants'))return{rowCount:1,rows:[{permission_id:'expense.create'}]};if(q.startsWith('SELECT permission_id,assignable'))return{rowCount:12,rows:Array.from({length:12},(_,i)=>({permission_id:'p'+i,assignable:true}))};throw new Error('Preview must not mutate: '+q);}};\n const out=await c.operation({client,actor:{userId:MANAGER},payload:{targetUserId:TARGET,presetId:'receptionist',mode:'preview',expectedGrantVersion:'2',reason:'پیش‌نمایش دسترسی منشی'}});assert.equal(out.result.mode,'preview');assert.deepEqual(out.result.revokedPermissionIds,['expense.create']);assert.equal(out.auditDetails.previewOnly,true);\n});\ntest('role preset cannot target Manager or apply unknown legacy preset',async()=>{
 await assert.rejects(command().operation({client:{async query(){return{rowCount:1,rows:[{user_id:MANAGER,is_manager:true}]};}},actor:{userId:MANAGER},payload:{targetUserId:MANAGER,presetId:'receptionist',mode:'replace',expectedGrantVersion:'0',reason:'تغییر دسترسی کاربر مطب'}}),e=>e.code==='MANAGER_GRANTS_ARE_IMPLICIT');
 await assert.rejects(command().operation({client:{query(){throw new Error('DB must not be reached');}},actor:{userId:MANAGER},payload:{targetUserId:TARGET,presetId:'software_support',mode:'replace',expectedGrantVersion:'0',reason:'تغییر دسترسی کاربر مطب'}}),e=>e.code==='INVALID_ROLE_PRESET');
});
test('stale permission version blocks role preset before grant mutations',async()=>{
 const c=command();const client={async query(sql){const q=String(sql);if(q.includes('FROM dr.users WHERE'))return{rowCount:1,rows:[{user_id:TARGET,is_manager:false}]};if(q.includes('FROM dr.user_permission_set_versions'))return{rowCount:1,rows:[{version:'9'}]};throw new Error('No grant mutation expected');}};
 await assert.rejects(c.operation({client,actor:{userId:MANAGER},payload:{targetUserId:TARGET,presetId:'assistant',mode:'add',expectedGrantVersion:'8',reason:'اعمال الگوی نقش دستیار'}}),e=>e.code==='PERMISSION_SET_VERSION_CONFLICT');
});
