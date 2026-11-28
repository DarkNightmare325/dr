import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';
import { hasInsurerResourceScope } from '../security/resource-scope.mjs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function registerPatientFinanceQuery(registry) {
  const id = 'finance.patient_ledger.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Patient finance query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'patient_finance', maxExecutionMs: 5000,
    assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: async ({ client, actor, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((k) => k !== 'patientId')) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA');
      if (typeof criteria.patientId !== 'string' || !UUID.test(criteria.patientId)) throw new QueryAuthorizationError('INVALID_PATIENT_ID');
      const result = await client.query(
        "SELECT e.id::text AS entry_id, e.account_type, e.entry_type, e.direction, e.amount_rial::text AS amount_rial, e.treatment_id::text AS treatment_id, e.description_snapshot, e.payment_method, e.payment_reference, e.created_at_utc, COALESCE((SELECT sum(a.amount_rial) FROM dr.finance_payment_allocations a WHERE a.charge_entry_id = e.id),0)::text AS allocated_rial FROM dr.finance_ledger_entries e WHERE e.patient_id = $1::uuid AND e.account_type IN ('patient_receivable','patient_installment_receivable') ORDER BY e.created_at_utc DESC, e.id DESC LIMIT $2",
        [criteria.patientId, page.limit],
      );
      const totals = await client.query(
        "SELECT COALESCE(sum(CASE WHEN direction = 'debit' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid AND account_type = 'patient_receivable'",
        [criteria.patientId],
      );
      const installmentTotals = await client.query(
        "SELECT COALESCE(sum(CASE WHEN direction = 'debit' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid AND account_type = 'patient_installment_receivable'",
        [criteria.patientId],
      );
      const installmentBalanceRial = installmentTotals.rows[0].balance_rial;
      return { items: [{ patientId: criteria.patientId, balanceRial: totals.rows[0].balance_rial,
        installmentBalanceRial,
        totalBalanceRial: (BigInt(totals.rows[0].balance_rial) + BigInt(installmentBalanceRial)).toString(),
        entries: result.rows.map((r) => ({ entryId: r.entry_id, accountType: r.account_type, entryType: r.entry_type, direction: r.direction, amountRial: r.amount_rial, allocatedRial: r.allocated_rial, treatmentId: r.treatment_id, description: r.description_snapshot, paymentMethod: r.payment_method, paymentReference: r.payment_reference, createdAtUtc: r.created_at_utc })) }], nextCursor: null };
    },
  }));
  return registry;
}
export function registerInsurerReceivablesQuery(registry) {
  const id = 'finance.insurer_receivables.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Insurer receivables query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'insurer_finance', maxExecutionMs: 5000,
    assertScope: async ({ client, actor, criteria }) => {
      if (actor?.isManager === true) return true;
      if (criteria?.insurerId) return hasInsurerResourceScope(client, actor, criteria.insurerId);
      const allowed = await client.query('SELECT EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants WHERE user_id = $1::uuid) AS allowed', [actor.userId]);
      return allowed.rows?.[0]?.allowed === true;
    },
    query: async ({ client, actor, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((k) => k !== 'insurerId')) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA');
      const insurerId = criteria.insurerId ?? null;
      if (insurerId !== null && (typeof insurerId !== 'string' || !UUID.test(insurerId))) throw new QueryAuthorizationError('INVALID_INSURER_ID');
      const result = await client.query(
        "SELECT i.id::text AS insurer_id, i.name AS insurer_name, count(e.id)::integer AS treatment_count, COALESCE(sum(e.amount_rial),0)::text AS claimed_rial, COALESCE(sum(COALESCE(a.allocated_rial,0)),0)::text AS allocated_to_claims_rial, COALESCE(sum(e.amount_rial - COALESCE(a.allocated_rial,0)),0)::text AS outstanding_rial, COALESCE(sum(e.amount_rial - COALESCE(a.allocated_rial,0)),0)::text AS receivable_rial, COALESCE(max(s.collected_rial),0)::text AS collected_rial, COALESCE(max(s.unapplied_credit_rial),0)::text AS unapplied_credit_rial FROM dr.insurers i LEFT JOIN dr.treatment_events t ON t.insurer_id = i.id LEFT JOIN dr.finance_ledger_entries e ON e.treatment_id = t.id AND e.account_type = 'insurer_receivable' LEFT JOIN LATERAL (SELECT sum(sa.amount_rial) AS allocated_rial FROM dr.insurer_settlement_allocations sa WHERE sa.receivable_entry_id = e.id) a ON TRUE LEFT JOIN LATERAL (SELECT COALESCE(sum(st.amount_rial),0) AS collected_rial, COALESCE(sum(st.amount_rial - COALESCE(x.allocated_rial,0)),0) AS unapplied_credit_rial FROM dr.insurer_settlements st LEFT JOIN LATERAL (SELECT sum(sa.amount_rial) AS allocated_rial FROM dr.insurer_settlement_allocations sa WHERE sa.settlement_id = st.id) x ON TRUE WHERE st.insurer_id = i.id) s ON TRUE WHERE ($1::uuid IS NULL OR i.id = $1::uuid) AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants us WHERE us.user_id = $4::uuid AND us.insurer_id = i.id)) GROUP BY i.id, i.name ORDER BY i.name, i.id LIMIT $2",
        [insurerId, page.limit, actor?.isManager === true, actor.userId],
      );
      const settlements = await client.query(
        'SELECT st.id::text AS settlement_id,st.insurer_id::text AS insurer_id,st.amount_rial::text AS amount_rial,' +
        'st.payment_method,st.payment_reference,st.payment_date_jalali::text AS recorded_date_jalali,' +
        'COALESCE(latest.payment_date_jalali,st.payment_date_jalali)::text AS effective_date_jalali,' +
        'latest.reason AS reconciliation_reason,latest.actor_label_snapshot AS reconciled_by,' +
        'latest.created_at_utc AS reconciled_at_utc,COALESCE(alloc.allocated_rial,0)::text AS allocated_rial,' +
        '(st.amount_rial-COALESCE(alloc.allocated_rial,0))::text AS unapplied_credit_rial ' +
        'FROM dr.insurer_settlements st ' +
        'LEFT JOIN LATERAL (SELECT x.payment_date_jalali,x.reason,x.actor_label_snapshot,x.created_at_utc ' +
        'FROM dr.insurer_settlement_date_reconciliations x WHERE x.settlement_id=st.id ' +
        'ORDER BY x.created_at_utc DESC,x.id DESC LIMIT 1) latest ON TRUE ' +
        'LEFT JOIN LATERAL (SELECT sum(sa.amount_rial) AS allocated_rial FROM dr.insurer_settlement_allocations sa ' +
        'WHERE sa.settlement_id=st.id) alloc ON TRUE ' +
        'WHERE ($1::uuid IS NULL OR st.insurer_id=$1::uuid) ' +
        'AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants us WHERE us.user_id=$4::uuid AND us.insurer_id=st.insurer_id)) ' +
        'ORDER BY COALESCE(latest.payment_date_jalali,st.payment_date_jalali) DESC NULLS LAST,st.id DESC LIMIT $2',
        [insurerId, Math.min(page.limit,100), actor?.isManager === true, actor.userId],
      );
      const settlementHistory = settlements.rows.map((s)=>({
        settlementId:s.settlement_id,insurerId:s.insurer_id,amountRial:s.amount_rial,
        method:s.payment_method,reference:s.payment_reference,
        recordedDateJalali:s.recorded_date_jalali,effectiveDateJalali:s.effective_date_jalali,
        reconciliationReason:s.reconciliation_reason,reconciledBy:s.reconciled_by,
        reconciledAtUtc:s.reconciled_at_utc,allocatedRial:s.allocated_rial,
        unappliedCreditRial:s.unapplied_credit_rial,
      }));
      return { items: result.rows.map((r) => ({ insurerId: r.insurer_id, insurerName: r.insurer_name, treatmentCount: r.treatment_count, claimedRial: r.claimed_rial, collectedRial: r.collected_rial, allocatedToClaimsRial: r.allocated_to_claims_rial, outstandingRial: r.outstanding_rial, receivableRial: r.receivable_rial, unappliedCreditRial: r.unapplied_credit_rial, settlementHistory:settlementHistory.filter((s)=>s.insurerId===r.insurer_id) })), nextCursor: null };
    },
  }));
  return registry;
}
