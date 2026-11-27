import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDashboardQueries } from '../src/queries/dashboard.mjs';

const USER='11111111-1111-4111-8111-111111111111';
const DOCTOR='22222222-2222-4222-8222-222222222222';

test('dashboard appointment counts require the exact doctor scope when filtered',async()=>{
 const entry=registerDashboardQueries(new Map()).get('dashboard.appointment_counts.view');
 assert.equal(entry.permissionId,'dashboard.appointment_counts.view');
 assert.equal(await entry.assertScope({actor:{isManager:true}}),true);
 assert.equal(await entry.assertScope({
  client:{query:async(sql,params)=>{assert.match(String(sql),/user_doctor_scope_grants/);assert.deepEqual(params,[USER,DOCTOR]);return{rows:[{allowed:true}]};}},
  actor:{userId:USER,isManager:false},criteria:{fromDateJalali:'1405-01-01',toDateJalali:'1405-01-31',doctorStaffId:DOCTOR},
 }),true);
 assert.equal(await entry.assertScope({
  client:{query:async()=>({rows:[{allowed:false}]})},actor:{userId:USER,isManager:false},
  criteria:{fromDateJalali:'1405-01-01',toDateJalali:'1405-01-31',doctorStaffId:DOCTOR},
 }),false);
});

test('appointment counts aggregate only rows allowed by patient/doctor resource scopes',async()=>{
 const entry=registerDashboardQueries(new Map()).get('dashboard.appointment_counts.view');
 let sql,params;
 const result=await entry.query({client:{query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
  total_count:12,scheduled_count:5,confirmed_count:2,arrived_count:1,completed_count:2,
  cancelled_count:1,no_show_count:1,prospect_count:3,linked_patient_count:9,
 }]};}},actor:{userId:USER,isManager:false},
 criteria:{fromDateJalali:'1405-01-01',toDateJalali:'1405-01-31'}});
 assert.match(sql,/user_doctor_scope_grants/);
 assert.match(sql,/user_patient_scope_grants/);
 assert.match(sql,/archived_at_utc IS NULL/);
 assert.deepEqual(params.slice(2),[null,false,USER]);
 assert.equal(result.totalCount,12);
 assert.equal(result.prospectCount,3);
});

test('treatment counts apply Mode D and hidden-row exclusions before aggregation for ordinary users',async()=>{
 const entry=registerDashboardQueries(new Map()).get('dashboard.treatment_counts.view');
 assert.equal(entry.permissionId,'dashboard.treatment_counts.view');
 let sql,params;
 const result=await entry.query({client:{query:async(statement,values)=>{sql=String(statement);params=values;return{rows:[{
  total_count:8,ordinary_count:8,insurance_only_count:0,patient_count:5,doctor_count:2,
 }]};}},actor:{userId:USER,isManager:false},
 criteria:{fromDateJalali:'1405-01-01',toDateJalali:'1405-02-01'}});
 assert.match(sql,/t\.treatment_mode<>'D'/);
 assert.match(sql,/t\.hidden_from_reception=FALSE/);
 assert.match(sql,/user_patient_scope_grants/);
 assert.deepEqual(params.slice(2),[null,false,USER]);
 assert.equal(result.totalCount,8);
 assert.equal(result.insuranceOnlyCount,0);
});

test('Manager treatment count includes Mode D aggregate values',async()=>{
 const entry=registerDashboardQueries(new Map()).get('dashboard.treatment_counts.view');
 let params;
 const result=await entry.query({client:{query:async(_sql,values)=>{params=values;return{rows:[{
  total_count:9,ordinary_count:8,insurance_only_count:1,patient_count:5,doctor_count:2,
 }]};}},actor:{userId:USER,isManager:true},
 criteria:{fromDateJalali:'1405-01-01',toDateJalali:'1405-02-01'}});
 assert.equal(params[3],true);
 assert.equal(result.insuranceOnlyCount,1);
});

test('inventory dashboard summary is aggregate-only and does not expose movements or item identities',async()=>{
 const entry=registerDashboardQueries(new Map()).get('dashboard.inventory_summary.view');
 assert.equal(entry.permissionId,'dashboard.inventory_summary.view');
 let sql;
 const result=await entry.query({client:{query:async(statement)=>{sql=String(statement);return{rows:[{
  active_item_count:120,inactive_item_count:3,low_stock_item_count:8,out_of_stock_item_count:2,
 }]};}},criteria:{}});
 assert.match(sql,/inventory_balance_projections/);
 assert.equal(sql.includes('inventory_movements'),false);
 assert.equal(result.activeItemCount,120);
 assert.equal(result.lowStockItemCount,8);
 assert.equal(result.outOfStockItemCount,2);
});

test('dashboard date and criteria validation runs before SQL',async()=>{
 const map=registerDashboardQueries(new Map());
 const client={query:async()=>{throw new Error('unexpected SQL');}};
 await assert.rejects(map.get('dashboard.appointment_counts.view').query({
  client,actor:{isManager:true},criteria:{fromDateJalali:'1405-01-31',toDateJalali:'1405-01-01'},
 }),{code:'DASHBOARD_APPOINTMENT_DATE_RANGE'});
 await assert.rejects(map.get('dashboard.treatment_counts.view').query({
  client,actor:{isManager:true},criteria:{fromDateJalali:'1405-01-01',toDateJalali:'1406-02-02'},
 }),{code:'DASHBOARD_TREATMENT_DATE_RANGE_TOO_LARGE'});
 await assert.rejects(map.get('dashboard.inventory_summary.view').query({
  client,criteria:{includeMovementDetails:true},
 }),{code:'INVALID_DASHBOARD_INVENTORY_CRITERIA'});
});
