import test from 'node:test';
import assert from 'node:assert/strict';
import { registerStaffCompensationQuery } from '../src/queries/staff-compensation.mjs';

const USER='11111111-1111-4111-8111-111111111111';
const STAFF='22222222-2222-4222-8222-222222222222';
const COMP='33333333-3333-4333-8333-333333333333';

test('staff compensation query uses a distinct canonical permission and checks exact employee scope', async()=>{
 const entry=registerStaffCompensationQuery(new Map()).get('staff.compensation.view');
 assert.equal(entry.permissionId,'staff.compensation.view');
 assert.equal(await entry.assertScope({actor:{isManager:true}}),true);
 assert.equal(await entry.assertScope({
  client:{query:async(sql,params)=>{assert.match(String(sql),/user_staff_scope_grants/);assert.deepEqual(params,[USER,STAFF]);return{rows:[{allowed:true}]};}},
  actor:{userId:USER,isManager:false},criteria:{staffId:STAFF},
 }),true);
 assert.equal(await entry.assertScope({
  client:{query:async()=>({rows:[{allowed:false}]})},actor:{userId:USER,isManager:false},criteria:{staffId:STAFF},
 }),false);
});

test('staff compensation projection remains bounded to explicitly scoped rows', async()=>{
 const entry=registerStaffCompensationQuery(new Map()).get('staff.compensation.view');
 let sql,params;
 const client={query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
  compensation_id:COMP,staff_id:STAFF,staff_name:'کارمند',effective_from_jalali:'1405-01-01',
  effective_to_jalali:null,compensation_model:'hourly',base_amount_rial:'0',hourly_amount_rial:'250000',
  per_shift_amount_rial:'0',overtime_multiplier:'1.400',reason:'قرارداد اولیه',
  creator_label_snapshot:'مدیر',created_at_utc:'2026-11-28T10:00:00Z',
 }]};}};
 const result=await entry.query({client,actor:{userId:USER,isManager:false},criteria:{staffId:STAFF},page:{cursor:null,limit:20}});
 assert.match(sql,/user_staff_scope_grants/);
 assert.deepEqual(params.slice(0,3),[STAFF,false,USER]);
 assert.equal(result.items[0].compensationId,COMP);
 assert.equal(result.items[0].hourlyAmountRial,'250000');
});

test('staff compensation query rejects unknown criteria before SQL',async()=>{
 const entry=registerStaffCompensationQuery(new Map()).get('staff.compensation.view');
 await assert.rejects(entry.query({client:{query:async()=>{throw new Error('unexpected');}},actor:{isManager:true},
  criteria:{staffId:STAFF,includeBankDetails:true},page:{cursor:null,limit:20}}),{code:'INVALID_COMPENSATION_QUERY'});
});
