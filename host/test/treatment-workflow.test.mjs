import test from 'node:test';
import assert from 'node:assert/strict';
import { createTreatment, createInsuranceOnlyTreatment, registerInsuranceOnlyTreatmentCommand, registerTreatmentCreateCommand } from '../src/commands/treatment-create.mjs';
import { registerTreatmentPatientHistoryQuery } from '../src/queries/treatment-patient-history.mjs';
const patientId='123e4567-e89b-12d3-a456-426614174000', doctorId='223e4567-e89b-12d3-a456-426614174000', actorId='323e4567-e89b-12d3-a456-426614174000';
const insurerId='423e4567-e89b-12d3-a456-426614174000', tariffLineId='523e4567-e89b-12d3-a456-426614174000', referralId='623e4567-e89b-12d3-a456-426614174000';
const payload={patientId,doctorStaffId:doctorId,serviceCode:'FILL-01',serviceName:'ترمیم',serviceDateJalali:'1405-08-06',mode:'A',surfaces:[{toothNumber:16,surfaceCode:'O'}]};
test('normal treatment rejects Mode D and invalid tooth surfaces before writes',async()=>{
 await assert.rejects(()=>createTreatment({client:{query:async()=>({rowCount:1,rows:[{id:patientId}]})},actor:{userId:actorId,displayName:'Manager',isManager:true},payload:{...payload,mode:'D'}}),e=>e.code==='MODE_D_REQUIRES_DEDICATED_COMMAND');
 await assert.rejects(()=>createTreatment({client:{query:async()=>({rowCount:1,rows:[{id:patientId}]})},actor:{userId:actorId,displayName:'Manager',isManager:true},payload:{...payload,surfaces:[{toothNumber:19,surfaceCode:'O'}]}}),e=>e.code==='INVALID_TREATMENT_SURFACE');
});
test('treatment writes clinical event, surfaces and initial version',async()=>{
 const calls=[];const client={query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('FROM dr.patients'))return{rowCount:1,rows:[{id:patientId}]};if(sql.includes('FROM dr.staff_members'))return{rowCount:1,rows:[{id:doctorId}]};if(sql.includes('INSERT INTO dr.treatment_events'))return{rowCount:1,rows:[{id:'623e4567-e89b-12d3-a456-426614174000'}]};return{rowCount:1,rows:[]};}};
 const result=await createTreatment({client,actor:{userId:actorId,displayName:'مدیر',isManager:true},payload,assertWorkdayOpen:async()=>{}});assert.equal(result.status,'performed');assert.equal(calls.filter(x=>x.sql.includes('INSERT INTO dr.')).length,3);assert.equal(calls[1].params[0],doctorId);
});
test('Mode D requires an active insurer tariff and stores immutable Rial snapshots',async()=>{
 const calls=[];const client={query:async(sql,params)=>{calls.push({sql,params});if(sql.includes('FROM dr.patients'))return{rowCount:1,rows:[{id:patientId}]};if(sql.includes('FROM dr.staff_members'))return{rowCount:1,rows:[{id:doctorId}]};if(sql.includes('FROM dr.tariff_versions v JOIN dr.tariff_lines'))return{rowCount:1,rows:[{contract_id:null}]};if(sql.includes('FROM dr.insurance_contracts'))return{rowCount:1,rows:[{id:'823e4567-e89b-12d3-a456-426614174000'}]};if(sql.includes('FROM dr.insurers'))return{rowCount:1,rows:[{insurer_id:insurerId,insurer_name:'بیمه نمونه',tariff_version_id:'723e4567-e89b-12d3-a456-426614174000',version_label:'1405-1',tariff_line_id:tariffLineId,tariff_type:'عمومی',service_code:'S-1',service_name:'ترمیم',free_price_rial:'1000000',contract_price_rial:'800000',insurer_share_rial:'500000',insurer_share_percent:'62.50',patient_share_rial:'300000',patient_share_percent:'37.50'}]};if(sql.includes('FROM dr.patient_insurance_referrals'))return{rowCount:1,rows:[{referral_id:referralId,referral_number:'R-1',policy_number:'P-1',expiry_date_jalali:'1405-12-29',patient_id:patientId,insurer_id:insurerId,insurer_name:'بیمه نمونه'}]};if(sql.includes('INSERT INTO dr.treatment_events'))return{rowCount:1,rows:[{id:'723e4567-e89b-12d3-a456-426614174000'}]};return{rowCount:1,rows:[]};}};
 const result=await createInsuranceOnlyTreatment({client,actor:{userId:actorId,displayName:'مدیر',isManager:true},payload:{...payload,mode:'D',insurerId,tariffLineId,referralId,insurerNameSnapshot:'بیمه نمونه',referralNumberSnapshot:'R-1',policyNumberSnapshot:'P-1'},assertWorkdayOpen:async()=>{}});
 const selectedQuery=calls.find(x=>x.sql.includes('FROM dr.insurers'));assert.match(selectedQuery.sql,/effective_from_jalali IS NULL OR v\.effective_from_jalali <= \$3::dr\.jalali_date/);assert.match(selectedQuery.sql,/effective_to_jalali IS NULL OR v\.effective_to_jalali >= \$3::dr\.jalali_date/);assert.equal(selectedQuery.params[2],'1405-08-06');
 const insert=calls.find(x=>x.sql.includes('INSERT INTO dr.treatment_events'));assert.equal(result.mode,'D');assert.equal(insert.params[14],insurerId);assert.equal(insert.params[15],referralId);assert.equal(insert.params[16],'بیمه نمونه');assert.equal(insert.params[27],'1000000');assert.equal(insert.params[31],'300000');assert.equal(result.tariffVersionId,'723e4567-e89b-12d3-a456-426614174000');
});
test('Mode D fails before writes if insurer and tariff are missing',async()=>{
 await assert.rejects(()=>createInsuranceOnlyTreatment({client:{query:async()=>({rowCount:1,rows:[{id:patientId}]})},actor:{userId:actorId,displayName:'مدیر',isManager:true},payload:{...payload,mode:'D',insurerNameSnapshot:'بیمه',referralNumberSnapshot:'R',policyNumberSnapshot:'P'}}),e=>e.code==='MODE_D_INSURER_TARIFF_AND_REFERRAL_REQUIRED');
});
test('treatment create and history query expose their exact permission identifiers',async()=>{
 const commands=new Map();registerTreatmentCreateCommand(commands);assert.equal(commands.get('treatment.create').permissionId,'treatment.create');assert.equal(await commands.get('treatment.create').assertScope({actor:{isManager:false}}),true);
 const queries=new Map();registerTreatmentPatientHistoryQuery(queries);const query=queries.get('treatment.patient_history.view');assert.equal(query.permissionId,'treatment.patient_history.view');assert.equal(await query.assertScope({actor:{isManager:false}}),false);
 let params;const result=await query.query({client:{query:async(_sql,values)=>{params=values;return{rows:[]};}},actor:{isManager:false},criteria:{patientId}});assert.deepEqual(params,[patientId,false]);assert.deepEqual(result.items,[]);
 const insuranceCommands=new Map();registerInsuranceOnlyTreatmentCommand(insuranceCommands);assert.equal(insuranceCommands.get('treatment.insurance_only.create').permissionId,'treatment.insurance_only.create');
});


test('Mode D refuses treatment outside the linked insurance contract validity window',async()=>{
 const contractId='823e4567-e89b-12d3-a456-426614174000';const calls=[];
 const client={query:async(sql,params)=>{
  calls.push({sql:String(sql),params});
  if(String(sql).includes('FROM dr.patients'))return{rowCount:1,rows:[{id:patientId}]};
  if(String(sql).includes('FROM dr.staff_members'))return{rowCount:1,rows:[{id:doctorId}]};
  if(String(sql).includes('FROM dr.tariff_versions v JOIN dr.tariff_lines'))return{rowCount:1,rows:[{contract_id:contractId}]};
  if(String(sql).includes('FROM dr.insurance_contracts'))return{rowCount:0,rows:[]};
  return{rowCount:1,rows:[]};
 }};
 await assert.rejects(()=>createInsuranceOnlyTreatment({
  client,actor:{userId:actorId,displayName:'مدیر',isManager:true},
  payload:{...payload,mode:'D',insurerId,tariffLineId,referralId,
   insurerNameSnapshot:'بیمه نمونه',referralNumberSnapshot:'R-1',policyNumberSnapshot:'P-1'},
  assertWorkdayOpen: async () => {},
 }),error=>error.code==='INSURANCE_CONTRACT_OUTSIDE_VALIDITY');
 const contractQuery=calls.find(x=>x.sql.includes('FROM dr.insurance_contracts'));
 assert.match(contractQuery.sql,/effective_from_jalali <= \$3::dr\.jalali_date/);
 assert.match(contractQuery.sql,/expiry_date_jalali >= \$3::dr\.jalali_date/);
 assert.equal(contractQuery.params[2],'1405-08-06');
 assert.equal(calls.some(x=>x.sql.includes('INSERT INTO dr.treatment_events')),false);
});
