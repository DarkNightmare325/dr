import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDoctorCommissionCommands } from '../src/commands/doctor-commission.mjs';

const actor = { userId:'11111111-1111-4111-8111-111111111111', displayName:'مدیر', isManager:true };
const doctorId = '22222222-2222-4222-8222-222222222222';
const accrualId = '33333333-3333-4333-8333-333333333333';
function command() {
  const registry = new Map();
  registerDoctorCommissionCommands(registry);
  return registry.get('payroll.doctor_commission.settings.edit');
}
function payload(overrides = {}) {
  return {
    doctorStaffId:doctorId, effectiveFromJalali:'۱۴۰۵/۰۱/۰۱',
    effectiveToJalali:'1405-12-29', freeRate:'35.5', franchiseRate:'20',
    insuranceRate:'15.75', insuranceBasis:'insurer_received', insurancePayoutBasis:'full_claimed',
    freePayoutCadence:'monthly', franchisePayoutCadence:'monthly',
    insurancePayoutCadence:'quarterly', ...overrides,
  };
}

test('doctor commission rate history stores normalized Jalali dates and exact percentage values', async () => {
  const calls = [];
  const client = { query:async (sql, params) => {
    calls.push({sql,params});
    if (sql.includes('FROM dr.staff_members')) return {rowCount:1,rows:[{id:doctorId}]};
    if (sql.includes('FROM dr.doctor_commission_rate_history')) return {rowCount:0,rows:[]};
    return {rowCount:1,rows:[]};
  }};
  const result = await command().operation({client,actor,payload:payload()});
  assert.equal(result.effectiveFromJalali,'1405-01-01');
  assert.equal(result.freeRate,'35.50');
  assert.equal(result.franchiseRate,'20.00');
  assert.equal(result.insuranceRate,'15.75');
  assert.equal(calls[2].params[4],'35.50');
  assert.equal(calls[2].params[6],'15.75');
  assert.equal(calls[2].params[8],'full_claimed');
  assert.equal(calls[2].params[11],'quarterly');
});

test('doctor commission rate history rejects overlapping periods and invalid rates', async () => {
  const overlapping = {query:async (sql) => sql.includes('FROM dr.staff_members')
    ? {rowCount:1,rows:[{id:doctorId}]} : {rowCount:1,rows:[{}]}};
  await assert.rejects(command().operation({client:overlapping,actor,payload:payload()}), {
    code:'DOCTOR_COMMISSION_RATE_RANGE_OVERLAP',
  });
  const noOverlap = {query:async (sql) => sql.includes('FROM dr.staff_members')
    ? {rowCount:1,rows:[{id:doctorId}]} : {rowCount:0,rows:[]}};
  await assert.rejects(command().operation({
    client:noOverlap,actor,payload:payload({insuranceRate:'100.01'}),
  }), {code:'INVALID_INSURANCE_COMMISSION_RATE'});
  await assert.rejects(command().operation({
    client:noOverlap,actor,payload:payload({insurancePayoutBasis:'whatever'}),
  }), {code:'INVALID_INSURANCE_PAYOUT_BASIS'});
  await assert.rejects(command().operation({
    client:noOverlap,actor,payload:payload({effectiveToJalali:'1405-13-01'}),
  }), {code:'INVALID_COMMISSION_EFFECTIVE_TO'});
});

test('doctor commission rate command is manager-only and rejects unknown payload keys', async () => {
  const registered = command();
  assert.equal(registered.permissionId,'payroll.doctor_commission.settings.edit');
  assert.equal(await registered.assertScope({actor:{isManager:false}}),true);
  assert.equal(await registered.assertScope({actor}),true);
  const registry = new Map();
  registerDoctorCommissionCommands(registry);
  assert.equal(registry.get('payroll.doctor_commission.settings.edit')?.permissionId, 'payroll.doctor_commission.settings.edit');
  assert.equal(await registry.get('payroll.doctor_commission.settings.edit').assertScope({ actor }), true);
  await assert.rejects(registered.operation({
    client:{query:async()=>({rowCount:1,rows:[]})},
    actor,payload:payload({force:true}),
  }), {code:'UNEXPECTED_DOCTOR_COMMISSION_FIELD'});
});


test('doctor commission payment records exact allocations against outstanding accruals',async()=>{
  const registry=new Map();
  registerDoctorCommissionCommands(registry);
  const command=registry.get('payroll.doctor_commission_payment.record');
  const calls=[];
  const client={query:async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('FROM dr.staff_members')) return {rowCount:1,rows:[{id:doctorId,full_name:'دکتر نمونه'}]};
    if(sql.includes('FROM dr.doctor_commission_accruals WHERE')) return {rowCount:1,rows:[{id:accrualId,doctor_staff_id:doctorId,bucket_code:'insurance',period_key:'1405-02',calculated_amount_rial:'20000',payout_cadence:'monthly'}]};
    if(sql.includes('AS paid FROM')) return {rowCount:1,rows:[{paid:'5000'}]};
    return {rowCount:1,rows:[]};
  }};
  const result=await command.operation({client,actor:{userId:'11111111-1111-4111-8111-111111111111',displayName:'مدیر',isManager:true},payload:{
    doctorStaffId:doctorId,periodKey:'1405-02',paymentDateJalali:'1405/02/20',
    amountRial:'7000',method:'transfer',reference:'PAY-1',
    allocations:[{accrualId,amountRial:'7000'}],
  }});
  assert.equal(result.amountRial,'7000');
  assert.equal(result.allocatedAmountRial,'7000');
  assert.equal(calls.filter(x=>x.sql.includes('INSERT INTO dr.doctor_commission_payment_allocations')).length,1);
  assert.equal(calls[1].params[4],'2026-05-10');
});

test('quarterly commission payments require a closed quarter and allow all three monthly accruals',async()=>{
  const registry=new Map();
  registerDoctorCommissionCommands(registry);
  const command=registry.get('payroll.doctor_commission_payment.record');
  const ids=[
    '33333333-3333-4333-8333-333333333331',
    '33333333-3333-4333-8333-333333333332',
    '33333333-3333-4333-8333-333333333333',
  ];
  const makeClient=()=>({query:async(sql,params)=>{
    if(sql.includes('FROM dr.staff_members')) return {rowCount:1,rows:[{id:doctorId,full_name:'دکتر نمونه'}]};
    if(sql.includes('FROM dr.doctor_commission_accruals WHERE')) {
      const month=ids.indexOf(params[0]) + 1;
      return {rowCount:1,rows:[{id:params[0],doctor_staff_id:doctorId,bucket_code:'insurance',
        period_key:`1405-0${month}`,payout_cadence:'quarterly',calculated_amount_rial:'10000'}]};
    }
    if(sql.includes('AS paid FROM')) return {rowCount:1,rows:[{paid:'0'}]};
    return {rowCount:1,rows:[]};
  }});
  const allocations=ids.map(accrualId=>({accrualId,amountRial:'10000'}));
  const base={doctorStaffId:doctorId,periodKey:'1405-01',amountRial:'30000',method:'transfer',allocations};
  await assert.rejects(command.operation({client:makeClient(),actor:{userId:actor.userId,displayName:'مدیر',isManager:true},
    payload:{...base,paymentDateJalali:'1405-03-29'}}),{code:'COMMISSION_QUARTER_NOT_CLOSED'});
  const result=await command.operation({client:makeClient(),actor:{userId:actor.userId,displayName:'مدیر',isManager:true},
    payload:{...base,paymentDateJalali:'1405-04-01'}});
  assert.equal(result.amountRial,'30000');
  assert.equal(result.periodKey,'1405-01');
});

test('commission payment reversal is manager-only, reasoned, append-only and supports partial reversals',async()=>{
  const registry=new Map();
  registerDoctorCommissionCommands(registry);
  const command=registry.get('payroll.doctor.commission.reverse');
  const originalPaymentId='44444444-4444-4444-8444-444444444444';
  const originalAllocationId='55555555-5555-4555-8555-555555555555';
  assert.equal(await command.assertScope({actor:{isManager:true}}),true);
  assert.equal(await command.assertScope({actor:{isManager:false}}),true);
  const makeClient=()=>({query:async(sql,params)=>{
    if(sql.includes('FROM dr.doctor_commission_payments WHERE')) return {rowCount:1,rows:[{
      id:originalPaymentId,doctor_staff_id:doctorId,doctor_name_snapshot:'دکتر نمونه',
      period_key:'1405-02',payment_model:'bucket_allocated',payment_date_jalali:'1405-02-20',
    }]};
    if(sql.includes('FROM dr.doctor_commission_payment_allocations WHERE id=')) return {rowCount:1,rows:[{
      id:originalAllocationId,payment_id:originalPaymentId,accrual_id:accrualId,
      bucket_code:'insurance',allocated_amount_rial:'8000',
    }]};
    if(sql.includes('AS reversed_amount')) return {rowCount:1,rows:[{reversed_amount:'2000'}]};
    return {rowCount:1,rows:[]};
  }});
  const base={paymentId:originalPaymentId,paymentDateJalali:'1405-03-01',amountRial:'3000',
    method:'transfer',reason:'اصلاح پرداخت اشتباه',allocations:[{allocationId:originalAllocationId,amountRial:'3000'}]};
  const result=await command.operation({client:makeClient(),actor,payload:base});
  assert.equal(result.status,'reversed');
  assert.equal(result.reversedAmountRial,'3000');
  const over=await assert.rejects(command.operation({client:makeClient(),actor,payload:{
    ...base,amountRial:'7000',allocations:[{allocationId:originalAllocationId,amountRial:'7000'}],
  }}));
  assert.equal(over.code,'COMMISSION_REVERSAL_EXCEEDS_UNREVERSED_AMOUNT');
  await assert.rejects(command.operation({client:makeClient(),actor,payload:{...base,reason:'bad\nreason'}}),
    {code:'INVALID_COMMISSION_REVERSAL_REASON'});
});

test('commission payout cannot mix free, franchise and insurance buckets in one payment',async()=>{
  const registry=new Map();
  registerDoctorCommissionCommands(registry);
  const command=registry.get('payroll.doctor_commission_payment.record');
  const ids=[
    '33333333-3333-4333-8333-333333333341',
    '33333333-3333-4333-8333-333333333342',
  ];
  const client={query:async(sql,params)=>{
    if(sql.includes('FROM dr.staff_members')) return {rowCount:1,rows:[{id:doctorId,full_name:'دکتر نمونه'}]};
    if(sql.includes('FROM dr.doctor_commission_accruals WHERE')) return {rowCount:1,rows:[{
      id:params[0],doctor_staff_id:doctorId,bucket_code:params[0]===ids[0]?'free':'franchise',
      period_key:'1405-02',payout_cadence:'monthly',calculated_amount_rial:'10000',
    }]};
    if(sql.includes('AS paid FROM')) return {rowCount:1,rows:[{paid:'0'}]};
    return {rowCount:1,rows:[]};
  }};
  await assert.rejects(command.operation({client,actor:{userId:actor.userId,displayName:'مدیر',isManager:true},payload:{
    doctorStaffId:doctorId,periodKey:'1405-02',paymentDateJalali:'1405-02-25',
    amountRial:'20000',method:'transfer',allocations:ids.map(accrualId=>({accrualId,amountRial:'10000'})),
  }}),{code:'MIXED_COMMISSION_PAYOUT_BUCKETS'});
});

test('commission payment reference rejects control characters before database access',async()=>{
  const registry=new Map();
  registerDoctorCommissionCommands(registry);
  const command=registry.get('payroll.doctor_commission_payment.record');
  await assert.rejects(command.operation({client:{query:async()=>{throw new Error('unexpected database access');}},
    actor,payload:{doctorStaffId:doctorId,periodKey:'1405-02',paymentDateJalali:'1405-02-20',
      amountRial:'100',method:'transfer',reference:'PAY-1\n',allocations:[{accrualId,amountRial:'100'}]}}),
    {code:'INVALID_COMMISSION_PAYMENT_REFERENCE'});
});

test('ordinary doctor can edit only their explicitly assigned commission settings', async () => {
  const registered = command();
  const calls = [];
  const client = { query: async (sql, params = []) => {
    const query = String(sql);
    calls.push({ query, params });
    if (query.includes('user_doctor_scope_grants')) return { rowCount: 1, rows: [{ allowed: true }] };
    if (query.includes("FROM dr.staff_members")) return { rowCount: 1, rows: [{ id: doctorId }] };
    if (query.includes('FROM dr.doctor_commission_rate_history')) return { rowCount: 0, rows: [] };
    return { rowCount: 1, rows: [] };
  } };
  const result = await registered.operation({
    client,
    actor: { userId: '11111111-1111-4111-8111-111111111111', displayName: 'پزشک', isManager: false },
    payload: payload(),
  });
  assert.equal(result.doctorStaffId, doctorId);
  assert.ok(calls.some((call) => call.query.includes('user_doctor_scope_grants')));
});

test('ordinary doctor without a matching assignment cannot edit another doctor commission settings', async () => {
  const registered = command();
  let businessWrites = 0;
  const client = { query: async (sql) => {
    if (String(sql).includes('user_doctor_scope_grants')) return { rowCount: 1, rows: [{ allowed: false }] };
    businessWrites += 1;
    throw new Error('business query must not execute without doctor scope');
  } };
  await assert.rejects(registered.operation({
    client,
    actor: { userId: '11111111-1111-4111-8111-111111111111', displayName: 'پزشک', isManager: false },
    payload: payload(),
  }), { code: 'RESOURCE_SCOPE_DENIED', status: 403 });
  assert.equal(businessWrites, 0);
});
