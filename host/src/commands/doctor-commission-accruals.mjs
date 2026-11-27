import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';

function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function rateBasisPoints(value) {
  const s = String(value);
  if (!/^(?:(?:0|[1-9][0-9]?)(?:\.[0-9]{1,2})?|100(?:\.0{1,2})?)$/.test(s)) fail('INVALID_STORED_COMMISSION_RATE', 500);
  const [whole, fraction = ''] = s.split('.');
  return BigInt(whole) * 100n + BigInt((fraction + '00').slice(0, 2));
}
function commissionAmount(basis, rate) {
  const amount = BigInt(basis);
  if (amount < 0n) fail('INVALID_COMMISSION_BASIS', 500);
  return ((amount * rateBasisPoints(rate)) + 5000n) / 10000n;
}

const CANDIDATES_SQL = `
WITH candidates AS (
  SELECT t.doctor_staff_id, 'free'::text AS bucket_code,
    substring(t.service_date_jalali::text,1,7) AS period_key,
    fs.gross_amount_rial::text AS basis_amount_rial, r.free_rate::text AS applied_rate,
    r.id::text AS rate_id, t.id::text AS treatment_id, 'full-discount'::text AS source_ref,
    r.free_payout_cadence AS payout_cadence
  FROM dr.treatment_events t
  JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id=t.id
  JOIN dr.doctor_commission_rate_history r ON r.doctor_staff_id=t.doctor_staff_id
    AND t.service_date_jalali >= r.effective_from_jalali
    AND (r.effective_to_jalali IS NULL OR t.service_date_jalali <= r.effective_to_jalali)
  WHERE t.status='performed' AND t.treatment_mode <> 'D' AND fs.is_full_discount=TRUE
    AND substring(t.service_date_jalali::text,1,7)=$1
    AND ($2::uuid[] IS NULL OR t.doctor_staff_id = ANY($2::uuid[]))

  UNION ALL

  SELECT t.doctor_staff_id, 'franchise'::text,
    substring(t.service_date_jalali::text,1,7),
    fs.patient_share_after_discount_rial::text, r.franchise_rate::text,
    r.id::text, t.id::text, 'patient-share'::text, r.franchise_payout_cadence
  FROM dr.treatment_events t
  JOIN dr.treatment_financial_snapshots fs ON fs.treatment_id=t.id
  JOIN dr.doctor_commission_rate_history r ON r.doctor_staff_id=t.doctor_staff_id
    AND t.service_date_jalali >= r.effective_from_jalali
    AND (r.effective_to_jalali IS NULL OR t.service_date_jalali <= r.effective_to_jalali)
  WHERE t.status='performed' AND t.treatment_mode <> 'D' AND fs.is_full_discount=FALSE
    AND fs.patient_share_after_discount_rial > 0
    AND substring(t.service_date_jalali::text,1,7)=$1
    AND ($2::uuid[] IS NULL OR t.doctor_staff_id = ANY($2::uuid[]))

  UNION ALL

  SELECT t.doctor_staff_id, 'insurance'::text,
    substring(t.service_date_jalali::text,1,7),
    e.amount_rial::text, r.insurance_rate::text,
    r.id::text, t.id::text, 'full-claim'::text, r.insurance_payout_cadence
  FROM dr.treatment_events t
  JOIN dr.finance_ledger_entries e ON e.treatment_id=t.id AND e.account_type='insurer_receivable'
  JOIN dr.doctor_commission_rate_history r ON r.doctor_staff_id=t.doctor_staff_id
    AND t.service_date_jalali >= r.effective_from_jalali
    AND (r.effective_to_jalali IS NULL OR t.service_date_jalali <= r.effective_to_jalali)
  WHERE t.status='performed' AND r.insurance_payout_basis='full_claimed'
    AND substring(t.service_date_jalali::text,1,7)=$1
    AND ($2::uuid[] IS NULL OR t.doctor_staff_id = ANY($2::uuid[]))

  UNION ALL

  SELECT t.doctor_staff_id, 'insurance'::text,
    substring(COALESCE(reconciled_date.payment_date_jalali, st.payment_date_jalali)::text,1,7),
    sa.amount_rial::text, r.insurance_rate::text,
    r.id::text, t.id::text, 'settlement:'||st.id::text, r.insurance_payout_cadence
  FROM dr.insurer_settlement_allocations sa
  JOIN dr.insurer_settlements st ON st.id=sa.settlement_id
  LEFT JOIN LATERAL (SELECT x.payment_date_jalali FROM dr.insurer_settlement_date_reconciliations x WHERE x.settlement_id=st.id ORDER BY x.created_at_utc DESC,x.id DESC LIMIT 1) reconciled_date ON TRUE
  JOIN dr.finance_ledger_entries e ON e.id=sa.receivable_entry_id AND e.account_type='insurer_receivable'
  JOIN dr.treatment_events t ON t.id=e.treatment_id
  JOIN dr.doctor_commission_rate_history r ON r.doctor_staff_id=t.doctor_staff_id
    AND t.service_date_jalali >= r.effective_from_jalali
    AND (r.effective_to_jalali IS NULL OR t.service_date_jalali <= r.effective_to_jalali)
  WHERE t.status='performed' AND r.insurance_payout_basis='collected_only'
    AND COALESCE(reconciled_date.payment_date_jalali, st.payment_date_jalali) IS NOT NULL
    AND substring(COALESCE(reconciled_date.payment_date_jalali, st.payment_date_jalali)::text,1,7)=$1
    AND ($2::uuid[] IS NULL OR t.doctor_staff_id = ANY($2::uuid[]))
)
SELECT doctor_staff_id::text, bucket_code, period_key, basis_amount_rial,
  applied_rate, rate_id, treatment_id, source_ref, payout_cadence
FROM candidates
ORDER BY doctor_staff_id, bucket_code, treatment_id, source_ref
`;

export function registerDoctorCommissionAccrualCommand(registry) {
  const id = 'payroll.doctor.commission.accrual.generate';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor commission accrual registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'doctor_commission_accrual', resource: 'doctor_commission',
    maxExecutionMs: 15000,
    assertScope: async () => true,
    operation: async ({ client, actor, payload }) => {
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)
        || Object.getPrototypeOf(payload) !== Object.prototype
        || Object.keys(payload).some((key) => key !== 'periodKey')) fail('INVALID_COMMISSION_ACCRUAL_PAYLOAD');
      if (typeof payload.periodKey !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(payload.periodKey)) fail('INVALID_COMMISSION_ACCRUAL_PERIOD');
      let scopedDoctorIds = null;
      if (actor?.isManager !== true) {
        const scopeRows = await client.query(
          'SELECT doctor_staff_id::text AS doctor_staff_id FROM dr.user_doctor_scope_grants WHERE user_id=$1::uuid ORDER BY doctor_staff_id',
          [actor.userId],
        );
        scopedDoctorIds = scopeRows.rows.map((row) => row.doctor_staff_id);
        if (scopedDoctorIds.length === 0) fail('RESOURCE_SCOPE_DENIED', 403);
      }
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended('dr.insurer-settlement-business-date',0))");
      const candidates = await client.query(CANDIDATES_SQL, [payload.periodKey, scopedDoctorIds]);
      let inserted = 0;
      let skipped = 0;
      const totals = { free: 0n, franchise: 0n, insurance: 0n };
      for (const row of candidates.rows) {
        const basis = BigInt(row.basis_amount_rial);
        const calculated = commissionAmount(basis, row.applied_rate);
        const sourceVersion = 'commission-v1:' + row.treatment_id + ':' + row.rate_id + ':' + row.source_ref;
        const result = await client.query(
          'INSERT INTO dr.doctor_commission_accruals (id,doctor_staff_id,bucket_code,period_key,basis_amount_rial,applied_rate,calculated_amount_rial,source_version,state,payout_cadence) VALUES ($1::uuid,$2::uuid,$3,$4,$5::bigint,$6::numeric,$7::bigint,$8,\'accrued\',$9) ON CONFLICT (doctor_staff_id,bucket_code,period_key,source_version) DO NOTHING',
          [randomUUID(), row.doctor_staff_id, row.bucket_code, payload.periodKey, basis.toString(), row.applied_rate, calculated.toString(), sourceVersion, row.payout_cadence],
        );
        if (result.rowCount === 1) {
          inserted += 1;
          totals[row.bucket_code] += calculated;
        } else skipped += 1;
      }
      return {
        periodKey: payload.periodKey, candidateCount: candidates.rows.length,
        insertedCount: inserted, alreadyGeneratedCount: skipped,
        totalsRial: { free: totals.free.toString(), franchise: totals.franchise.toString(), insurance: totals.insurance.toString() },
        status: 'generated',
      };
    },
  }));
  return registry;
}
