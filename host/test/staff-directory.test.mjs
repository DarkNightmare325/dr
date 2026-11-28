import test from 'node:test';
import assert from 'node:assert/strict';
import { registerStaffDirectoryCommand } from '../src/commands/staff-directory.mjs';
import { registerStaffDirectoryQuery } from '../src/queries/staff-directory.mjs';

const actor={userId:'11111111-1111-4111-8111-111111111111',displayName:'مدیر',isManager:true};
const staffId='22222222-2222-4222-8222-222222222222';
function commands(){const map=new Map();registerStaffDirectoryCommand(map);return map;}

test('staff directory business operations use distinct canonical permissions', async()=>{
 const map=commands();
 for(const id of ['staff.profile.create','staff.profile.edit','staff.profile.deactivate']){
  assert.equal(map.get(id)?.permissionId,id);
  assert.equal(await map.get(id).assertScope({actor}),true);
 }
 assert.equal(await map.get('staff.profile.create').assertScope({actor:{isManager:false}}),false);
 for(const id of ['staff.profile.edit','staff.profile.deactivate']) {
  assert.equal(await map.get(id).assertScope({client:{query:async()=>({rows:[{allowed:true}]})},actor:{userId:actor.userId,isManager:false}}),true);
  assert.equal(await map.get(id).assertScope({client:{query:async()=>({rows:[{allowed:false}]})},actor:{userId:actor.userId,isManager:false}}),false);
 }
});

test('staff create normalizes Persian national ID and Jalali date',async()=>{
 const calls=[];
 const result=await commands().get('staff.profile.create').operation({client:{query:async(sql,params)=>{
  calls.push({sql,params});
  if(sql.includes('SELECT id FROM dr.staff_members'))return{rowCount:0,rows:[]};
  return{rowCount:1,rows:[]};
 }},actor,payload:{operation:'create',fullName:'دستیار نمونه',nationalId:'۱۲۳۴۵۶۷۸۹۱',phone:'02112345678',mobile:'09120000000',positionCode:'assistant',startDateJalali:'۱۴۰۵/۰۱/۰۱'}});
 assert.equal(result.status,'active');
 assert.equal(calls[0].params[0],'1234567891');
 assert.equal(calls[1].params[6],'1405-01-01');
});

test('staff create rejects duplicate and invalid national IDs',async()=>{
 const duplicate={query:async()=>({rowCount:1,rows:[{}]})};
 await assert.rejects(commands().get('staff.profile.create').operation({client:duplicate,actor,
  payload:{operation:'create',fullName:'نمونه',nationalId:'1234567891',positionCode:'assistant'}}),{code:'DUPLICATE_STAFF_NATIONAL_ID'});
 await assert.rejects(commands().get('staff.profile.create').operation({client:duplicate,actor,
  payload:{operation:'create',fullName:'نمونه',nationalId:'1111111111',positionCode:'assistant'}}),{code:'INVALID_STAFF_NATIONAL_ID'});
});

test('staff profile edit is separately granted and only changes allowlisted fields',async()=>{
 const calls=[];
 const result=await commands().get('staff.profile.edit').operation({client:{query:async(sql,params)=>{
  calls.push({sql,params});return{rowCount:1,rows:[{id:staffId,full_name:'نام جدید',position_code:'doctor',status:'active'}]};
 }},actor,payload:{operation:'update',staffId,fullName:'نام جدید',positionCode:'doctor'}});
 assert.equal(result.fullName,'نام جدید');
 assert.match(calls[0].sql,/updated_at_utc=clock_timestamp/);
});

test('staff deactivation permission cannot be used for unrelated staff-profile edits',async()=>{
 const command=commands().get('staff.profile.deactivate');
 await assert.rejects(command.operation({client:{query:async()=>{throw new Error('must not query');}},actor,
  payload:{operation:'update',staffId,fullName:'نام جدید'}}),{code:'STAFF_OPERATION_PERMISSION_MISMATCH'});
});

test('staff deactivation and reactivation retain a dedicated permission',async()=>{
 const calls=[];
 const command=commands().get('staff.profile.deactivate');
 const result=await command.operation({client:{query:async(sql,params)=>{
  calls.push({sql,params});return{rowCount:1,rows:[{id:staffId,full_name:'کارمند',status:params[1]}]};
 }},actor,payload:{operation:'deactivate',staffId}});
 assert.equal(result.status,'inactive');
 assert.equal(calls[0].params[1],'inactive');
});

test('staff directory includes only explicitly assigned doctors for doctor-scoped users', async () => {
 const map = new Map(); registerStaffDirectoryQuery(map);
 const query = map.get('staff.directory.view');
 const ordinaryActor = { userId: actor.userId, isManager: false };
 let scopeQueries = 0;
 const scopeClient = { query: async (sql) => {
  scopeQueries += 1;
  if (String(sql).includes('user_staff_scope_grants')) return { rows: [{ allowed: false }] };
  if (String(sql).includes('user_doctor_scope_grants')) return { rows: [{ allowed: true }] };
  throw new Error('Unexpected scope SQL');
 }};
 assert.equal(await query.assertScope({ client: scopeClient, actor: ordinaryActor }), true);
 assert.equal(scopeQueries, 2);

 let directorySql = '';
 const directoryClient = { query: async (sql, params) => {
  directorySql = String(sql);
  assert.match(directorySql, /user_staff_scope_grants/);
  assert.match(directorySql, /user_doctor_scope_grants/);
  assert.match(directorySql, /position_code ILIKE/);
  assert.equal(params[0], false);
  assert.equal(params[1], ordinaryActor.userId);
  return { rows: [{
   id: staffId, full_name: 'دکتر نمونه', phone: null, mobile: null,
   position_code: 'doctor', status: 'active', start_date_jalali: null,
   end_date_jalali: null, notes: null, created_at_utc: '2026-11-27',
   updated_at_utc: '2026-11-27',
  }] };
 }};
 const result = await query.query({
  client: directoryClient, actor: ordinaryActor,
  criteria: { status: 'active', positionCode: 'doctor' },
  page: { cursor: null, limit: 20 },
 });
 assert.equal(result.items.length, 1);
 assert.equal(result.items[0].staffId, staffId);
});

test('staff directory read query keeps its independent projection permission',async()=>{
 const map=new Map();registerStaffDirectoryQuery(map);const query=map.get('staff.directory.view');
 assert.equal(query.permissionId,'staff.directory.view');
 assert.equal(await query.assertScope({client:{query:async()=>({rows:[{allowed:true}]})},actor:{userId:actor.userId,isManager:false}}),true);
 assert.equal(await query.assertScope({client:{query:async()=>({rows:[{allowed:false}]})},actor:{userId:actor.userId,isManager:false}}),false);
 await assert.rejects(query.query({client:{query:async()=>{throw new Error('unexpected');}},criteria:{search:42},page:{cursor:null,limit:20}}));
 const client={query:async(sql,params)=>{assert.match(String(sql),/user_staff_scope_grants/);assert.equal(params[0],true);return{rows:[{id:staffId,full_name:'کارمند',phone:null,mobile:'0912',position_code:'assistant',status:'active',start_date_jalali:'1405-01-01',end_date_jalali:null,notes:null,created_at_utc:'2026-11-27',updated_at_utc:'2026-11-27'}]};}};
 const result=await query.query({client,actor:{isManager:true,userId:actor.userId},criteria:{search:'کارمند'},page:{cursor:null,limit:20}});
 assert.equal(result.items[0].staffId,staffId);
 assert.equal(result.items[0].mobile,'0912');
});

test('staff profile edit refuses an unassigned row before updating it', async () => {
 const command=commands().get('staff.profile.edit');
 let writes=0;
 const client={query:async(sql)=>{
  if(String(sql).includes('user_staff_scope_grants'))return{rowCount:1,rows:[{allowed:false}]};
  writes+=1;throw new Error('No staff update SQL should run without row scope');
 }};
 await assert.rejects(command.operation({
  client,actor:{userId:actor.userId,displayName:'کاربر',isManager:false},
  payload:{operation:'update',staffId,fullName:'نام جدید'},
 }),{code:'RESOURCE_SCOPE_DENIED',status:403});
 assert.equal(writes,0);
});
