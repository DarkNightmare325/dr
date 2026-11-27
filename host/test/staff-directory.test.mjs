import test from 'node:test';
import assert from 'node:assert/strict';
import { registerStaffDirectoryCommand } from '../src/commands/staff-directory.mjs';
import { registerStaffDirectoryQuery } from '../src/queries/staff-directory.mjs';

const actor={userId:'11111111-1111-4111-8111-111111111111',displayName:'مدیر',isManager:true};
const staffId='22222222-2222-4222-8222-222222222222';
function command(){const map=new Map();registerStaffDirectoryCommand(map);return map.get('staff.directory.manage');}
test('staff create normalizes Persian national ID and Jalali date',async()=>{
 const calls=[];
 const client={query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('SELECT id FROM dr.staff_members'))return{rowCount:0,rows:[]};return{rowCount:1,rows:[]};}};
 const result=await command().operation({client,actor,payload:{operation:'create',fullName:'دستیار نمونه',nationalId:'۰۰۱۲۳۴۵۶۷۸۹',phone:'02112345678',mobile:'09120000000',positionCode:'assistant',startDateJalali:'۱۴۰۵/۰۱/۰۱'}});
 assert.equal(result.status,'active');
 assert.equal(calls[0].params[0],'00123456789');
 assert.equal(calls[1].params[6],'1405-01-01');
});
test('staff directory rejects duplicate national IDs and invalid payloads',async()=>{
 const client={query:async()=>({rowCount:1,rows:[{}]})};
 await assert.rejects(command().operation({client,actor,payload:{operation:'create',fullName:'نمونه',nationalId:'00123456789',positionCode:'assistant'}}),{code:'DUPLICATE_STAFF_NATIONAL_ID'});
 await assert.rejects(command().operation({client,actor,payload:{operation:'create',fullName:'نمونه',nationalId:'1111111111',positionCode:'assistant'}}),{code:'INVALID_STAFF_NATIONAL_ID'});
});
test('staff directory update is limited to supported profile fields',async()=>{
 const calls=[];const client={query:async(sql,params)=>{calls.push({sql,params});return{rowCount:1,rows:[{id:staffId,full_name:'نام جدید',position_code:'doctor',status:'active'}]};}};
 const result=await command().operation({client,actor,payload:{operation:'update',staffId,fullName:'نام جدید',positionCode:'doctor'}});
 assert.equal(result.fullName,'نام جدید');
 assert.match(calls[0].sql,/updated_at_utc=clock_timestamp/);
});
test('staff directory query validates filters and returns bounded profiles',async()=>{
 const map=new Map();registerStaffDirectoryQuery(map);const query=map.get('staff.directory.view');
 assert.equal(await query.assertScope({actor:{isManager:false}}),true);
 await assert.rejects(query.query({client:{query:async()=>{throw new Error('unexpected');}},criteria:{search:42},page:{cursor:null,limit:20}}));
 const client={query:async(_sql,params)=>({rows:[{id:staffId,full_name:'کارمند',phone:null,mobile:'0912',position_code:'assistant',status:'active',start_date_jalali:'1405-01-01',end_date_jalali:null,notes:null,created_at_utc:'2026-11-27',updated_at_utc:'2026-11-27'}]})};
 const result=await query.query({client,criteria:{search:'کارمند'},page:{cursor:null,limit:20}});
 assert.equal(result.items[0].staffId,staffId);
 assert.equal(result.items[0].mobile,'0912');
});
