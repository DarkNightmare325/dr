import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDoctorCommissionQuery } from '../src/queries/doctor-commission.mjs';

const doctorId='22222222-2222-4222-8222-222222222222';
const accrualId='33333333-3333-4333-8333-333333333333';
function setup() {
  const registry=new Map();
  registerDoctorCommissionQuery(registry);
  return registry.get('payroll.doctor.commission.view');
}
test('doctor commission query permits only Manager or the explicitly scoped linked doctor', async()=>{
  const q=setup();
  assert.equal(q.permissionId,'payroll.doctor.commission.view');
  assert.equal(await q.assertScope({actor:{isManager:true}}),true);
  assert.equal(await q.assertScope({actor:{isManager:false}}),false);
});

test('ordinary doctor can view only the commission record for their own linked staff identity', async () => {
  const q = setup();
  const actorId = '11111111-1111-4111-8111-111111111111';
  let params;
  const allowed = await q.assertScope({
    client: { query: async (sql, values) => {
      assert.match(String(sql), /JOIN dr.user_doctor_scope_grants/);
      assert.match(String(sql), /u.staff_id = \$2::uuid/);
      params = values;
      return { rowCount: 1, rows: [{ allowed: true }] };
    } },
    actor: { userId: actorId, isManager: false },
    criteria: { doctorStaffId: doctorId },
  });
  assert.equal(allowed, true);
  assert.deepEqual(params, [actorId, doctorId]);
});

test('doctor commission query rejects malformed filters and cursors before SQL',async()=>{
  const q=setup();
  const client={query:async()=>{throw new Error('unexpected SQL');}};
  for(const criteria of [{periodKey:'1405-13'},{doctorStaffId:'bad'},{bucketCode:'other'},{extra:true}]) {
    await assert.rejects(q.query({client,criteria,page:{cursor:null,limit:20}}));
  }
  await assert.rejects(q.query({client,criteria:{},page:{cursor:'not-a-cursor',limit:20}}));
});
test('doctor commission query returns net allocated payments, rate history and payment history',async()=>{
  const q=setup();
  const calls=[];
  const client={query:async(sql,params)=>{
    calls.push({sql,params});
    if(sql.includes('FROM dr.doctor_commission_accruals a')) return {rows:[{
      accrual_id:accrualId,doctor_staff_id:doctorId,doctor_name:'دکتر نمونه',bucket_code:'insurance',
      period_key:'1405-02',basis_amount_rial:'100000',applied_rate:'20.00',
      calculated_amount_rial:'20000',paid_amount_rial:'5000',source_version:'v1',
      created_at_utc:'2026-11-27T10:00:00Z',
    }]};
    if(sql.includes('FROM dr.doctor_commission_rate_history r')) return {rows:[{
      id:'44444444-4444-4444-8444-444444444444',doctor_staff_id:doctorId,doctor_name:'دکتر نمونه',
      effective_from_jalali:'1405-01-01',effective_to_jalali:null,free_rate:'30.00',
      franchise_rate:'20.00',insurance_rate:'20.00',insurance_basis:'insurer_received',insurance_payout_basis:'full_claimed',
      free_payout_cadence:'monthly',franchise_payout_cadence:'monthly',insurance_payout_cadence:'quarterly',
    }]};
    return {rows:[{
      payment_id:'55555555-5555-4555-8555-555555555555',doctor_staff_id:doctorId,
      doctor_name_snapshot:'دکتر نمونه',period_key:'1405-02',payment_date_jalali:'1405-02-20',
      amount_rial:'5000',method_code:'transfer',reference:'REF-1',allocated_amount_rial:'5000',
    }]};
  }};
  const result=await q.query({client,actor:{isManager:true,userId:'11111111-1111-4111-8111-111111111111'},criteria:{doctorStaffId:doctorId,periodKey:'1405-02'},page:{cursor:null,limit:20}});
  assert.equal(result.items[0].outstandingAmountRial,'15000');
  assert.equal(result.items[0].state,'partially_paid');
  assert.equal(result.rateHistory[0].insurancePayoutCadence,'quarterly');
  assert.equal(result.rateHistory[0].insurancePayoutBasis,'full_claimed');
  assert.equal(result.payments[0].amountRial,'5000');
  assert.match(calls[2].sql, /CASE WHEN a\.reverses_allocation_id IS NULL THEN a\.allocated_amount_rial ELSE -a\.allocated_amount_rial END/);
  assert.equal(calls.length,3);
});
