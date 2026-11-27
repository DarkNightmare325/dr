import { QueryAuthorizationError } from '../security/query-authorization.mjs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function registerPatientFinanceQuery(registry) {
  const id = 'finance.patient_ledger.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Patient finance query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'patient_finance', maxExecutionMs: 5000, assertScope: async () => true,
    query: async ({ client, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((k) => k !== 'patientId')) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA');
      if (typeof criteria.patientId !== 'string' || !UUID.test(criteria.patientId)) throw new QueryAuthorizationError('INVALID_PATIENT_ID');
      const result = await client.query(
        "SELECT e.id::text AS entry_id, e.account_type, e.entry_type, e.direction, e.amount_rial::text AS amount_rial, e.treatment_id::text AS treatment_id, e.description_snapshot, e.payment_method, e.payment_reference, e.created_at_utc, COALESCE((SELECT sum(a.amount_rial) FROM dr.finance_payment_allocations a WHERE a.charge_entry_id = e.id),0)::text AS allocated_rial FROM dr.finance_ledger_entries e WHERE e.patient_id = $1::uuid AND e.account_type = 'patient_receivable' ORDER BY e.created_at_utc DESC, e.id DESC LIMIT $2",
        [criteria.patientId, page.limit],
      );
      const totals = await client.query(
        "SELECT COALESCE(sum(CASE WHEN direction = 'debit' THEN amount_rial ELSE -amount_rial END),0)::text AS balance_rial FROM dr.finance_ledger_entries WHERE patient_id = $1::uuid AND account_type = 'patient_receivable'",
        [criteria.patientId],
      );
      return { items: [{ patientId: criteria.patientId, balanceRial: totals.rows[0].balance_rial, entries: result.rows.map((r) => ({ entryId: r.entry_id, accountType: r.account_type, entryType: r.entry_type, direction: r.direction, amountRial: r.amount_rial, allocatedRial: r.allocated_rial, treatmentId: r.treatment_id, description: r.description_snapshot, paymentMethod: r.payment_method, paymentReference: r.payment_reference, createdAt: r.created_at_utc })) }], nextCursor: null };
    },
  }));
  return registry;
}
