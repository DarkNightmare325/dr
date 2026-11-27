import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasDoctorResourceScope } from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_DOCTOR_COMMISSION_PAYLOAD');
}
function date(value, code) {
  if (typeof value !== 'string' || value.length > 24) fail(code);
  try { return normalizeJalaliDateInput(value); } catch { fail(code); }
}
function percent(value, code) {
  const input = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof input !== 'string' || !/^(?:0|[1-9][0-9]?)(?:\.\d{1,2})?$/.test(input)) fail(code);
  const [whole, fraction = ''] = input.split('.');
  const basisPoints = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(basisPoints) || basisPoints > 10000) fail(code);
  return (basisPoints / 100).toFixed(2);
}
function cadence(value, code) {
  if (!['monthly','quarterly','manual'].includes(value)) fail(code);
  return value;
}

function quarterStart(periodKey) {
  const [year, month] = periodKey.split('-').map(Number);
  const firstMonth = Math.floor((month - 1) / 3) * 3 + 1;
  return `${year}-${String(firstMonth).padStart(2, '0')}`;
}
function nextQuarterStart(periodKey) {
  const [year, month] = periodKey.split('-').map(Number);
  const nextMonth = Math.floor((month - 1) / 3) * 3 + 4;
  return nextMonth > 12 ? `${year + 1}-01-01` : `${year}-${String(nextMonth).padStart(2, '0')}-01`;
}

function rial(value, code) {
  const input = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof input !== 'string' || !/^[1-9][0-9]{0,18}$/.test(input) || BigInt(input) > 9223372036854775807n) fail(code);
  return input;
}

export function registerDoctorCommissionPaymentCommand(registry) {
  const id = 'payroll.doctor_commission_payment.record';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor commission payment registry collision.');
  registry.set(id, Object.freeze({
    permissionId:id, entityType:'doctor_commission_payment', resource:'doctor_commission',
    maxExecutionMs:9000,
    assertScope:async () => true,
    operation:async ({client,actor,payload}) => {
      object(payload);
      if (Object.keys(payload).some((key)=>!['doctorStaffId','periodKey','paymentDateJalali','amountRial','method','reference','allocations'].includes(key))) fail('UNEXPECTED_COMMISSION_PAYMENT_FIELD');
      if (typeof payload.doctorStaffId !== 'string' || !UUID.test(payload.doctorStaffId)) fail('INVALID_DOCTOR_STAFF_ID');
      if (!(await hasDoctorResourceScope(client, actor, payload.doctorStaffId))) fail('RESOURCE_SCOPE_DENIED', 403);
      if (typeof payload.periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.periodKey)) fail('INVALID_COMMISSION_PERIOD_KEY');
      const paymentDate = date(payload.paymentDateJalali,'INVALID_COMMISSION_PAYMENT_DATE');
      const amount = rial(payload.amountRial,'INVALID_COMMISSION_PAYMENT_AMOUNT');
      if (!['cash','card','transfer','other'].includes(payload.method)) fail('INVALID_COMMISSION_PAYMENT_METHOD');
      if (payload.reference != null && (typeof payload.reference !== 'string' || !payload.reference.trim() || payload.reference.trim().length>120 || /[\u0000-\u001f\u007f]/.test(payload.reference))) fail('INVALID_COMMISSION_PAYMENT_REFERENCE');
      if (!Array.isArray(payload.allocations) || payload.allocations.length<1 || payload.allocations.length>100) fail('INVALID_COMMISSION_ALLOCATIONS');
      const seen=new Set(); let allocated=0n;
      const allocations=[];
      let cadenceForPayment=null;
      let bucketForPayment=null;
      for (const item of payload.allocations) {
        object(item);
        if (Object.keys(item).some((key)=>!['accrualId','amountRial'].includes(key))) fail('INVALID_COMMISSION_ALLOCATION');
        if (typeof item.accrualId!=='string' || !UUID.test(item.accrualId) || seen.has(item.accrualId)) fail('INVALID_COMMISSION_ALLOCATION');
        seen.add(item.accrualId);
        const value=rial(item.amountRial,'INVALID_COMMISSION_ALLOCATION_AMOUNT');
        allocated+=BigInt(value); allocations.push({accrualId:item.accrualId,amount:value});
      }
      if (allocated!==BigInt(amount)) fail('COMMISSION_PAYMENT_ALLOCATION_MISMATCH');
      const doctor=await client.query("SELECT id,full_name FROM dr.staff_members WHERE id=$1::uuid AND status='active' FOR UPDATE",[payload.doctorStaffId]);
      if(doctor.rowCount!==1) fail('ACTIVE_DOCTOR_NOT_FOUND',404);
      const paymentId=randomUUID();
      await client.query(
        'INSERT INTO dr.doctor_commission_payments (id,doctor_staff_id,doctor_name_snapshot,payment_model,payment_date_jalali,payment_date_gregorian,period_key,amount_rial,method_code,reference,paid_by_user_id,paid_by_label_snapshot) VALUES ($1::uuid,$2::uuid,$3,\'bucket_allocated\',$4::dr.jalali_date,$5::date,$6,$7::bigint,$8,$9,$10::uuid,$11)',
        [paymentId,payload.doctorStaffId,doctor.rows[0].full_name,paymentDate,jalaliToGregorianIsoDate(paymentDate),payload.periodKey,amount,payload.method,payload.reference?.trim()||null,actor.userId,actor.displayName],
      );
      for(const allocation of allocations) {
        const accrual=await client.query(
          'SELECT id,doctor_staff_id,bucket_code,period_key,payout_cadence,calculated_amount_rial::text FROM dr.doctor_commission_accruals WHERE id=$1::uuid FOR UPDATE',
          [allocation.accrualId],
        );
        if(accrual.rowCount!==1 || accrual.rows[0].doctor_staff_id!==payload.doctorStaffId) fail('COMMISSION_ACCRUAL_MISMATCH',409);
        const row=accrual.rows[0];
        if(bucketForPayment===null) bucketForPayment=row.bucket_code;
        else if(bucketForPayment!==row.bucket_code) fail('MIXED_COMMISSION_PAYOUT_BUCKETS',409);
        if(!['free','franchise','insurance'].includes(row.bucket_code)) fail('INVALID_STORED_COMMISSION_BUCKET',500);
        if(!['monthly','quarterly','manual'].includes(row.payout_cadence)) fail('INVALID_STORED_COMMISSION_CADENCE',500);
        if(cadenceForPayment===null) cadenceForPayment=row.payout_cadence;
        else if(cadenceForPayment!==row.payout_cadence) fail('MIXED_COMMISSION_PAYOUT_CADENCES',409);
        if(row.payout_cadence==='quarterly') {
          if(quarterStart(payload.periodKey)!==payload.periodKey || quarterStart(row.period_key)!==payload.periodKey) fail('COMMISSION_QUARTER_PERIOD_MISMATCH',409);
          if(paymentDate<nextQuarterStart(payload.periodKey)) fail('COMMISSION_QUARTER_NOT_CLOSED',409);
        } else if(row.period_key!==payload.periodKey) fail('COMMISSION_ACCRUAL_MISMATCH',409);
        const paid=await client.query(
          'SELECT COALESCE(sum(CASE WHEN x.reverses_allocation_id IS NULL THEN x.allocated_amount_rial ELSE -x.allocated_amount_rial END),0)::text AS paid FROM dr.doctor_commission_payment_allocations x LEFT JOIN dr.doctor_commission_payment_allocations o ON o.id=x.reverses_allocation_id WHERE (x.accrual_id=$1::uuid AND x.reverses_allocation_id IS NULL) OR o.accrual_id=$1::uuid',
          [allocation.accrualId],
        );
        if(BigInt(paid.rows[0].paid)+BigInt(allocation.amount)>BigInt(accrual.rows[0].calculated_amount_rial)) fail('COMMISSION_ALLOCATION_EXCEEDS_OUTSTANDING',409);
        await client.query(
          'INSERT INTO dr.doctor_commission_payment_allocations (id,payment_id,accrual_id,bucket_code,allocated_amount_rial) VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5::bigint)',
          [randomUUID(),paymentId,allocation.accrualId,accrual.rows[0].bucket_code,allocation.amount],
        );
      }
      return {entityId:paymentId,doctorStaffId:payload.doctorStaffId,periodKey:payload.periodKey,amountRial:amount,allocatedAmountRial:allocated.toString(),status:'recorded'};
    },
  }));
  return registry;
}


export function registerDoctorCommissionReversalCommand(registry) {
  const id = 'payroll.doctor.commission.reverse';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor commission reversal registry collision.');
  registry.set(id, Object.freeze({
    permissionId:id, entityType:'doctor_commission_reversal', resource:'doctor_commission',
    maxExecutionMs:9000,
    assertScope:async () => true,
    operation:async ({client,actor,payload}) => {
      object(payload);
      if(Object.keys(payload).some((key)=>!['paymentId','paymentDateJalali','amountRial','method','reference','reason','allocations'].includes(key))) fail('UNEXPECTED_COMMISSION_REVERSAL_FIELD');
      if(typeof payload.paymentId!=='string' || !UUID.test(payload.paymentId)) fail('INVALID_COMMISSION_PAYMENT_ID');
      const paymentDate=date(payload.paymentDateJalali,'INVALID_COMMISSION_REVERSAL_DATE');
      const amount=rial(payload.amountRial,'INVALID_COMMISSION_REVERSAL_AMOUNT');
      if(!['cash','card','transfer','other'].includes(payload.method)) fail('INVALID_COMMISSION_REVERSAL_METHOD');
      if(payload.reference!=null && (typeof payload.reference!=='string' || !payload.reference.trim() || payload.reference.trim().length>120 || /[\u0000-\u001f\u007f]/.test(payload.reference))) fail('INVALID_COMMISSION_REVERSAL_REFERENCE');
      if(typeof payload.reason!=='string' || !payload.reason.trim() || payload.reason.trim().length>500 || /[\u0000-\u001f\u007f]/.test(payload.reason)) fail('INVALID_COMMISSION_REVERSAL_REASON');
      if(!Array.isArray(payload.allocations) || payload.allocations.length<1 || payload.allocations.length>100) fail('INVALID_COMMISSION_REVERSAL_ALLOCATIONS');
      const seen=new Set(); let total=0n; const allocations=[];
      for(const item of payload.allocations) {
        object(item);
        if(Object.keys(item).some((key)=>!['allocationId','amountRial'].includes(key))) fail('INVALID_COMMISSION_REVERSAL_ALLOCATION');
        if(typeof item.allocationId!=='string' || !UUID.test(item.allocationId) || seen.has(item.allocationId)) fail('INVALID_COMMISSION_REVERSAL_ALLOCATION');
        seen.add(item.allocationId);
        const value=rial(item.amountRial,'INVALID_COMMISSION_REVERSAL_ALLOCATION_AMOUNT');
        total+=BigInt(value); allocations.push({allocationId:item.allocationId,amount:value});
      }
      if(total!==BigInt(amount)) fail('COMMISSION_REVERSAL_TOTAL_MISMATCH');
      const originalPayment=await client.query(
        'SELECT id,doctor_staff_id,doctor_name_snapshot,period_key,payment_model,payment_date_jalali::text AS payment_date_jalali FROM dr.doctor_commission_payments WHERE id=$1::uuid FOR UPDATE',
        [payload.paymentId],
      );
      if(originalPayment.rowCount!==1 || originalPayment.rows[0].payment_model!=='bucket_allocated') fail('REVERSIBLE_COMMISSION_PAYMENT_NOT_FOUND',404);
      if (!(await hasDoctorResourceScope(client, actor, originalPayment.rows[0].doctor_staff_id))) fail('RESOURCE_SCOPE_DENIED', 403);
      if(paymentDate<originalPayment.rows[0].payment_date_jalali) fail('COMMISSION_REVERSAL_DATE_PRECEDES_PAYMENT',409);
      const doctorLock=await client.query('SELECT id FROM dr.staff_members WHERE id=$1::uuid FOR UPDATE',[originalPayment.rows[0].doctor_staff_id]);
      if(doctorLock.rowCount!==1) fail('COMMISSION_REVERSAL_DOCTOR_NOT_FOUND',404);
      const originals=[];
      for(const allocation of allocations) {
        const original=await client.query(
          'SELECT id,payment_id,accrual_id,bucket_code,allocated_amount_rial::text FROM dr.doctor_commission_payment_allocations WHERE id=$1::uuid FOR UPDATE',
          [allocation.allocationId],
        );
        if(original.rowCount!==1 || original.rows[0].payment_id!==payload.paymentId
          || original.rows[0].accrual_id==null) fail('COMMISSION_REVERSAL_ALLOCATION_MISMATCH',409);
        const reversed=await client.query(
          'SELECT COALESCE(sum(allocated_amount_rial),0)::text AS reversed_amount FROM dr.doctor_commission_payment_allocations WHERE reverses_allocation_id=$1::uuid',
          [allocation.allocationId],
        );
        if(BigInt(reversed.rows[0].reversed_amount)+BigInt(allocation.amount)>BigInt(original.rows[0].allocated_amount_rial)) fail('COMMISSION_REVERSAL_EXCEEDS_UNREVERSED_AMOUNT',409);
        originals.push({allocation,original:original.rows[0]});
      }
      const reversalPaymentId=randomUUID();
      await client.query(
        'INSERT INTO dr.doctor_commission_payments (id,doctor_staff_id,doctor_name_snapshot,payment_model,payment_date_jalali,payment_date_gregorian,period_key,amount_rial,method_code,reference,paid_by_user_id,paid_by_label_snapshot,reversal_reason) VALUES ($1::uuid,$2::uuid,$3,\'reversal\',$4::dr.jalali_date,$5::date,$6,$7::bigint,$8,$9,$10::uuid,$11,$12)',
        [reversalPaymentId,originalPayment.rows[0].doctor_staff_id,originalPayment.rows[0].doctor_name_snapshot,
          paymentDate,jalaliToGregorianIsoDate(paymentDate),originalPayment.rows[0].period_key,amount,payload.method,
          payload.reference?.trim()||null,actor.userId,actor.displayName,payload.reason.trim()],
      );
      for(const entry of originals) {
        await client.query(
          'INSERT INTO dr.doctor_commission_payment_allocations (id,payment_id,accrual_id,bucket_code,allocated_amount_rial,reverses_allocation_id) VALUES ($1::uuid,$2::uuid,NULL,$3,$4::bigint,$5::uuid)',
          [randomUUID(),reversalPaymentId,entry.original.bucket_code,entry.allocation.amount,entry.original.id],
        );
      }
      return {entityId:reversalPaymentId,originalPaymentId:payload.paymentId,doctorStaffId:originalPayment.rows[0].doctor_staff_id,
        periodKey:originalPayment.rows[0].period_key,amountRial:amount,reversedAmountRial:total.toString(),status:'reversed'};
    },
  }));
  return registry;
}

export function registerDoctorCommissionCommands(registry) {
  const id = 'payroll.doctor_commission.settings.edit';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor commission command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'doctor_commission', resource: 'doctor_commission',
    maxExecutionMs: 7000,
    assertScope: async () => true,
    operation: async ({ client, actor, payload }) => {
      object(payload);
      const allowed = [
        'doctorStaffId','effectiveFromJalali','effectiveToJalali',
        'freeRate','franchiseRate','insuranceRate','insuranceBasis','insurancePayoutBasis',
        'freePayoutCadence','franchisePayoutCadence','insurancePayoutCadence',
      ];
      if (Object.keys(payload).some((key) => !allowed.includes(key))) fail('UNEXPECTED_DOCTOR_COMMISSION_FIELD');
      if (typeof payload.doctorStaffId !== 'string' || !UUID.test(payload.doctorStaffId)) fail('INVALID_DOCTOR_STAFF_ID');
      if (!(await hasDoctorResourceScope(client, actor, payload.doctorStaffId))) fail('RESOURCE_SCOPE_DENIED', 403);
      const start = date(payload.effectiveFromJalali, 'INVALID_COMMISSION_EFFECTIVE_FROM');
      const end = payload.effectiveToJalali == null ? null : date(payload.effectiveToJalali, 'INVALID_COMMISSION_EFFECTIVE_TO');
      if (end && end < start) fail('INVALID_COMMISSION_EFFECTIVE_RANGE');
      const freeRate = percent(payload.freeRate, 'INVALID_FREE_COMMISSION_RATE');
      const franchiseRate = percent(payload.franchiseRate, 'INVALID_FRANCHISE_COMMISSION_RATE');
      const insuranceRate = percent(payload.insuranceRate, 'INVALID_INSURANCE_COMMISSION_RATE');
      if (!['performed_value','patient_received','insurer_received'].includes(payload.insuranceBasis)) fail('INVALID_INSURANCE_COMMISSION_BASIS');
      const insurancePayoutBasis = payload.insurancePayoutBasis ?? 'collected_only';
      if (!['collected_only','full_claimed'].includes(insurancePayoutBasis)) fail('INVALID_INSURANCE_PAYOUT_BASIS');
      const freeCadence = cadence(payload.freePayoutCadence, 'INVALID_FREE_PAYOUT_CADENCE');
      const franchiseCadence = cadence(payload.franchisePayoutCadence, 'INVALID_FRANCHISE_PAYOUT_CADENCE');
      const insuranceCadence = cadence(payload.insurancePayoutCadence, 'INVALID_INSURANCE_PAYOUT_CADENCE');

      // Lock the doctor row so two concurrent rate-history writes cannot overlap.
      const doctor = await client.query(
        'SELECT id FROM dr.staff_members WHERE id=$1::uuid AND status=\'active\' FOR UPDATE',
        [payload.doctorStaffId],
      );
      if (doctor.rowCount !== 1) fail('ACTIVE_DOCTOR_NOT_FOUND', 404);
      const overlap = await client.query(
        'SELECT 1 FROM dr.doctor_commission_rate_history WHERE doctor_staff_id=$1::uuid ' +
        'AND (effective_to_jalali IS NULL OR effective_to_jalali >= $2::dr.jalali_date) ' +
        'AND ($3::dr.jalali_date IS NULL OR effective_from_jalali <= $3::dr.jalali_date) LIMIT 1',
        [payload.doctorStaffId, start, end],
      );
      if (overlap.rowCount) fail('DOCTOR_COMMISSION_RATE_RANGE_OVERLAP', 409);
      const idValue = randomUUID();
      await client.query(
        'INSERT INTO dr.doctor_commission_rate_history ' +
        '(id,doctor_staff_id,effective_from_jalali,effective_to_jalali,free_rate,franchise_rate,insurance_rate,' +
        'insurance_basis,insurance_payout_basis,free_payout_cadence,franchise_payout_cadence,insurance_payout_cadence,' +
        'actor_user_id,actor_label_snapshot,source_version) ' +
        'VALUES ($1::uuid,$2::uuid,$3::dr.jalali_date,$4::dr.jalali_date,$5::numeric,$6::numeric,$7::numeric,' +
        '$8,$9,$10,$11,$12,$13::uuid,$14,$15)',
        [idValue,payload.doctorStaffId,start,end,freeRate,franchiseRate,insuranceRate,
          payload.insuranceBasis,insurancePayoutBasis,freeCadence,franchiseCadence,insuranceCadence,
          actor.userId,actor.displayName,'host-doctor-commission-v2'],
      );
      return {
        entityId:idValue, doctorStaffId:payload.doctorStaffId,
        effectiveFromJalali:start, effectiveToJalali:end,
        freeRate, franchiseRate, insuranceRate, insuranceBasis:payload.insuranceBasis, insurancePayoutBasis,
        status:'recorded',
      };
    },
  }));
  registerDoctorCommissionPaymentCommand(registry);
  registerDoctorCommissionReversalCommand(registry);
  return registry;
}
