import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasOwnDoctorCommissionScope } from '../security/resource-scope.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BUCKETS = ['free','franchise','insurance'];
function invalid(code) { throw new QueryAuthorizationError(code, 400); }
function normalize(criteria) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype
    || Object.keys(criteria).some((key) => !['doctorStaffId','periodKey','bucketCode'].includes(key))) {
    invalid('INVALID_DOCTOR_COMMISSION_QUERY');
  }
  const doctorStaffId = criteria.doctorStaffId ?? null;
  const periodKey = criteria.periodKey ?? null;
  const bucketCode = criteria.bucketCode ?? null;
  if (doctorStaffId !== null && (typeof doctorStaffId !== 'string' || !UUID.test(doctorStaffId))) invalid('INVALID_DOCTOR_STAFF_ID');
  if (periodKey !== null && (typeof periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey))) invalid('INVALID_COMMISSION_PERIOD_KEY');
  if (bucketCode !== null && !BUCKETS.includes(bucketCode)) invalid('INVALID_COMMISSION_BUCKET');
  return { doctorStaffId, periodKey, bucketCode };
}
function encodeCursor(row) {
  return Buffer.from(JSON.stringify({
    periodKey:row.period_key, doctorStaffId:row.doctor_staff_id,
    bucketCode:row.bucket_code, id:row.accrual_id,
  }), 'utf8').toString('base64url');
}
function decodeCursor(value) {
  if (value === null) return null;
  try {
    const json = Buffer.from(value,'base64url').toString('utf8');
    const c = JSON.parse(json);
    if (Buffer.from(json,'utf8').toString('base64url') !== value
      || !c || Object.keys(c).sort().join(',') !== 'bucketCode,doctorStaffId,id,periodKey'
      || !/^\d{4}-(0[1-9]|1[0-2])$/.test(c.periodKey)
      || !BUCKETS.includes(c.bucketCode) || !UUID.test(c.doctorStaffId) || !UUID.test(c.id)) throw new Error();
    return c;
  } catch { invalid('INVALID_DOCTOR_COMMISSION_CURSOR'); }
}

export function registerDoctorCommissionQuery(registry) {
  const id = 'payroll.doctor.commission.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor commission query registry collision.');
  registry.set(id, Object.freeze({
    permissionId:id, resource:'doctor_commission', maxExecutionMs:8000,
    assertScope:async ({client,actor,criteria}) => {
      const f = normalize(criteria ?? {});
      if (actor?.isManager === true) return true;
      if (f.doctorStaffId !== null) return hasOwnDoctorCommissionScope(client, actor, f.doctorStaffId);
      if (!client || typeof client.query !== 'function' || typeof actor?.userId !== 'string') return false;
      const own = await client.query('SELECT staff_id::text AS staff_id FROM dr.users WHERE user_id=$1::uuid', [actor.userId]);
      return own.rowCount === 1 && typeof own.rows[0].staff_id === 'string'
        && await hasOwnDoctorCommissionScope(client, actor, own.rows[0].staff_id);
    },
    query:async ({client,actor,criteria,page}) => {
      const f = normalize(criteria);
      const cursor = decodeCursor(page.cursor);
      const result = await client.query(
        'SELECT a.id::text AS accrual_id,a.doctor_staff_id::text AS doctor_staff_id,' +
        's.full_name AS doctor_name,a.bucket_code,a.period_key,a.basis_amount_rial::text AS basis_amount_rial,' +
        'a.applied_rate::text AS applied_rate,a.calculated_amount_rial::text AS calculated_amount_rial,a.payout_cadence,' +
        'COALESCE(paid.amount_rial,0)::text AS paid_amount_rial,' +
        '(a.calculated_amount_rial-COALESCE(paid.amount_rial,0))::text AS outstanding_amount_rial,' +
        'a.source_version,a.created_at_utc ' +
        'FROM dr.doctor_commission_accruals a JOIN dr.staff_members s ON s.id=a.doctor_staff_id ' +
        'LEFT JOIN LATERAL (SELECT sum(CASE WHEN x.reverses_allocation_id IS NULL THEN x.allocated_amount_rial ELSE -x.allocated_amount_rial END) AS amount_rial ' +
        'FROM dr.doctor_commission_payment_allocations x ' +
        'LEFT JOIN dr.doctor_commission_payment_allocations original ON original.id=x.reverses_allocation_id ' +
        'WHERE (x.accrual_id=a.id AND x.reverses_allocation_id IS NULL) OR original.accrual_id=a.id) paid ON TRUE ' +
        'WHERE ($1::uuid IS NULL OR a.doctor_staff_id=$1::uuid) ' +
        'AND ($2::text IS NULL OR a.period_key=$2) AND ($3::text IS NULL OR a.bucket_code=$3) ' +
        'AND ($4::text IS NULL OR a.period_key<$4 OR (a.period_key=$4 AND a.doctor_staff_id>$5::uuid) ' +
        'OR (a.period_key=$4 AND a.doctor_staff_id=$5::uuid AND a.bucket_code>$6) ' +
        'OR (a.period_key=$4 AND a.doctor_staff_id=$5::uuid AND a.bucket_code=$6 AND a.id<$7::uuid)) ' +
        'AND ($9::boolean OR (a.doctor_staff_id=(SELECT u.staff_id FROM dr.users u WHERE u.user_id=$10::uuid) ' +
        'AND EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id=$10::uuid AND ds.doctor_staff_id=a.doctor_staff_id))) ' +
        'ORDER BY a.period_key DESC,a.doctor_staff_id ASC,a.bucket_code ASC,a.id DESC LIMIT $8',
        [f.doctorStaffId,f.periodKey,f.bucketCode,cursor?.periodKey ?? null,
          cursor?.doctorStaffId ?? null,cursor?.bucketCode ?? null,cursor?.id ?? null,page.limit+1,
          actor?.isManager === true,actor.userId],
      );
      const visible = result.rows.slice(0,page.limit);
      const rateHistory = await client.query(
        'SELECT r.id::text AS id,r.doctor_staff_id::text AS doctor_staff_id,s.full_name AS doctor_name,' +
        'r.effective_from_jalali::text AS effective_from_jalali,r.effective_to_jalali::text AS effective_to_jalali,' +
        'r.free_rate::text AS free_rate,r.franchise_rate::text AS franchise_rate,r.insurance_rate::text AS insurance_rate,' +
        'r.insurance_basis,r.insurance_payout_basis,r.free_payout_cadence,r.franchise_payout_cadence,r.insurance_payout_cadence ' +
        'FROM dr.doctor_commission_rate_history r JOIN dr.staff_members s ON s.id=r.doctor_staff_id ' +
        'WHERE ($1::uuid IS NULL OR r.doctor_staff_id=$1::uuid) ' +
        'AND ($2::text IS NULL OR (r.effective_from_jalali::text <= ($2 || \'-32\') ' +
        'AND (r.effective_to_jalali IS NULL OR r.effective_to_jalali::text >= ($2 || \'-01\')))) ' +
        'AND ($3::boolean OR (r.doctor_staff_id=(SELECT u.staff_id FROM dr.users u WHERE u.user_id=$4::uuid) ' +
        'AND EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id=$4::uuid AND ds.doctor_staff_id=r.doctor_staff_id))) ' +
        'ORDER BY r.effective_from_jalali DESC,r.doctor_staff_id ASC LIMIT 100',
        [f.doctorStaffId,f.periodKey,actor?.isManager === true,actor.userId],
      );
      const payments = await client.query(
        'SELECT p.id::text AS payment_id,p.doctor_staff_id::text AS doctor_staff_id,p.doctor_name_snapshot,' +
        'p.period_key,p.payment_date_jalali::text AS payment_date_jalali,p.amount_rial::text AS amount_rial,' +
        'p.payment_model,p.reversal_reason,p.method_code,p.reference,COALESCE(sum(CASE WHEN a.reverses_allocation_id IS NULL ' +
        'THEN a.allocated_amount_rial ELSE -a.allocated_amount_rial END),0)::text AS allocated_amount_rial ' +
        'FROM dr.doctor_commission_payments p LEFT JOIN dr.doctor_commission_payment_allocations a ON a.payment_id=p.id ' +
        'WHERE ($1::uuid IS NULL OR p.doctor_staff_id=$1::uuid) AND ($2::text IS NULL OR p.period_key=$2) ' +
        'AND ($3::boolean OR (p.doctor_staff_id=(SELECT u.staff_id FROM dr.users u WHERE u.user_id=$4::uuid) ' +
        'AND EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id=$4::uuid AND ds.doctor_staff_id=p.doctor_staff_id))) ' +
        'GROUP BY p.id ORDER BY p.payment_date_gregorian DESC,p.id DESC LIMIT 100',
        [f.doctorStaffId,f.periodKey,actor?.isManager === true,actor.userId],
      );
      return {
        items:visible.map((r)=>({
          accrualId:r.accrual_id,doctorStaffId:r.doctor_staff_id,doctorName:r.doctor_name,
          bucketCode:r.bucket_code,periodKey:r.period_key,basisAmountRial:r.basis_amount_rial,
          appliedRate:r.applied_rate,calculatedAmountRial:r.calculated_amount_rial,payoutCadence:r.payout_cadence,
          paidAmountRial:r.paid_amount_rial,outstandingAmountRial:r.outstanding_amount_rial,
          state:BigInt(r.paid_amount_rial)===0n?'accrued':
            BigInt(r.paid_amount_rial)>=BigInt(r.calculated_amount_rial)?'paid':'partially_paid',
          sourceVersion:r.source_version,createdAtUtc:r.created_at_utc,
        })),
        rateHistory:rateHistory.rows.map((r)=>({
          id:r.id,doctorStaffId:r.doctor_staff_id,doctorName:r.doctor_name,
          effectiveFromJalali:r.effective_from_jalali,effectiveToJalali:r.effective_to_jalali,
          freeRate:r.free_rate,franchiseRate:r.franchise_rate,insuranceRate:r.insurance_rate,
          insuranceBasis:r.insurance_basis,insurancePayoutBasis:r.insurance_payout_basis,freePayoutCadence:r.free_payout_cadence,
          franchisePayoutCadence:r.franchise_payout_cadence,insurancePayoutCadence:r.insurance_payout_cadence,
        })),
        payments:payments.rows.map((r)=>({
          paymentId:r.payment_id,doctorStaffId:r.doctor_staff_id,doctorName:r.doctor_name_snapshot,
          paymentModel:r.payment_model,reversalReason:r.reversal_reason,periodKey:r.period_key,
          paymentDateJalali:r.payment_date_jalali,amountRial:r.amount_rial,
          allocatedAmountRial:r.allocated_amount_rial,method:r.method_code,reference:r.reference,
        })),
        nextCursor:result.rows.length>page.limit&&visible.length?encodeCursor(visible[visible.length-1]):null,
      };
    },
  }));
  return registry;
}
