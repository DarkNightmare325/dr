import test from 'node:test';
import assert from 'node:assert/strict';
import { registerStaffShiftRosterQuery } from '../src/queries/staff-shift-roster.mjs';

const USER='11111111-1111-4111-8111-111111111111';
const STAFF='22222222-2222-4222-8222-222222222222';
const SHIFT='33333333-3333-4333-8333-333333333333';
const DOCTOR='44444444-4444-4444-8444-444444444444';

test('shift roster query requires staff scope and a distinct canonical grant',async()=>{
 const entry=registerStaffShiftRosterQuery(new Map()).get('shift.roster.view');
 assert.equal(entry.permissionId,'shift.roster.view');
 assert.equal(await entry.assertScope({actor:{isManager:true}}),true);
 assert.equal(await entry.assertScope({
  client:{query:async(sql,params)=>{assert.match(String(sql),/user_staff_scope_grants/);assert.deepEqual(params,[USER,STAFF]);return{rows:[{allowed:true}]};}},
  actor:{userId:USER,isManager:false},criteria:{staffId:STAFF,startDateJalali:'1405-01-01',endDateJalali:'1405-01-31'},
 }),true);
 assert.equal(await entry.assertScope({
  client:{query:async()=>({rows:[{allowed:false}]})},actor:{userId:USER,isManager:false},
  criteria:{staffId:STAFF,startDateJalali:'1405-01-01',endDateJalali:'1405-01-31'},
 }),false);
});

test('shift roster returns assistant shift and assigned doctor snapshots under a staff row filter',async()=>{
 const entry=registerStaffShiftRosterQuery(new Map()).get('shift.roster.view');
 let sql,params;
 const client={query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
  shift_id:SHIFT,staff_id:STAFF,staff_name_snapshot:'دستیار',work_date_jalali:'1405-01-03',
  work_date_gregorian:'2026-03-23',start_time_local:'09:00:00',end_time_local:'14:00:00',
  attendance_state:'present',overtime_minutes:'30',notes:null,status:'approved',
  created_at_utc:'2026-03-23T10:00:00Z',doctors:[{doctorStaffId:DOCTOR,doctorName:'پزشک'}],
 }]};}};
 const result=await entry.query({client,actor:{userId:USER,isManager:false},
  criteria:{staffId:STAFF,startDateJalali:'1405-01-01',endDateJalali:'1405-01-31'},
  page:{cursor:null,limit:20}});
 assert.match(sql,/user_staff_scope_grants/);
 assert.match(sql,/NOT EXISTS \(SELECT 1 FROM dr\.staff_shift_void_events/);
 assert.deepEqual(params.slice(2,6),[STAFF,null,false,USER]);
 assert.equal(result.items[0].shiftId,SHIFT);
 assert.equal(result.items[0].doctors[0].doctorStaffId,DOCTOR);
});

test('shift roster rejects an excessive Jalali range before database access',async()=>{
 const entry=registerStaffShiftRosterQuery(new Map()).get('shift.roster.view');
 await assert.rejects(entry.query({client:{query:async()=>{throw new Error('unexpected');}},actor:{isManager:true},
  criteria:{startDateJalali:'1404-01-01',endDateJalali:'1405-12-29'},page:{cursor:null,limit:20}}),
  {code:'SHIFT_ROSTER_RANGE_MUST_BE_WITHIN_367_DAYS'});
});
