import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';
const QUERY_ID = 'insurance.directory.view';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function registerInsuranceDirectoryQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) throw new TypeError('Insurance query registry collision.');
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID, resource: 'insurance_catalog', maxExecutionMs: 4000,
    assertScope: async () => true,
    query: async ({ client, actor, criteria }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((k) => !['insurerId', 'includeInactive'].includes(k))) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      const insurerId = criteria.insurerId ?? null;
      if (insurerId !== null && (typeof insurerId !== 'string' || !UUID.test(insurerId))) throw new QueryAuthorizationError('INVALID_INSURER_ID', 400);
      const includeInactive = criteria.includeInactive ?? false;
      if (typeof includeInactive !== 'boolean') throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      const result = await client.query(
        'SELECT i.id::text AS insurer_id, i.name, i.notes, i.status, ' +
        'c.id::text AS contract_id, c.contract_number, c.effective_from_jalali::text AS effective_from_jalali, ' +
        'c.expiry_date_jalali::text AS expiry_date_jalali, c.status AS contract_status, ' +
        'v.id::text AS tariff_version_id, v.version_label, v.version_order, v.status AS tariff_status, ' +
        'v.effective_from_jalali::text AS tariff_effective_from_jalali, v.effective_to_jalali::text AS tariff_effective_to_jalali, ' +
        'l.id::text AS tariff_line_id, l.tariff_type, l.service_code, l.service_name, ' +
        'l.free_price_rial::text AS free_price_rial, l.contract_price_rial::text AS contract_price_rial, ' +
        'l.insurer_share_rial::text AS insurer_share_rial, l.insurer_share_percent::text AS insurer_share_percent, ' +
        'l.patient_share_rial::text AS patient_share_rial, l.patient_share_percent::text AS patient_share_percent ' +
        'FROM dr.insurers i LEFT JOIN dr.insurance_contracts c ON c.insurer_id = i.id ' +
        'LEFT JOIN dr.tariff_versions v ON v.insurer_id = i.id AND (c.id IS NULL OR v.contract_id = c.id OR v.contract_id IS NULL) ' +
        'LEFT JOIN dr.tariff_lines l ON l.tariff_version_id = v.id ' +
        'WHERE ($1::uuid IS NULL OR i.id = $1::uuid) AND ($2::boolean OR i.status = \'active\') ' +
        'AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants s WHERE s.user_id = $4::uuid AND s.insurer_id = i.id)) ' +
        'ORDER BY i.normalized_name, c.effective_from_gregorian DESC NULLS LAST, v.version_order DESC NULLS LAST, l.service_code NULLS FIRST',
        [insurerId, includeInactive, actor?.isManager === true, actor.userId],
      );
      return { items: result.rows.map((r) => ({
        insurerId: r.insurer_id, name: r.name, notes: r.notes, status: r.status,
        contract: r.contract_id ? { contractId: r.contract_id, contractNumber: r.contract_number, effectiveFromJalali: r.effective_from_jalali, expiryDateJalali: r.expiry_date_jalali, status: r.contract_status } : null,
        tariffVersion: r.tariff_version_id ? { tariffVersionId: r.tariff_version_id, label: r.version_label, order: r.version_order, status: r.tariff_status, effectiveFromJalali: r.tariff_effective_from_jalali, effectiveToJalali: r.tariff_effective_to_jalali } : null,
        tariffLine: r.tariff_line_id ? { tariffLineId: r.tariff_line_id, tariffType: r.tariff_type, serviceCode: r.service_code, serviceName: r.service_name,
          freePriceRial: r.free_price_rial, contractPriceRial: r.contract_price_rial, insurerShareRial: r.insurer_share_rial,
          insurerSharePercent: r.insurer_share_percent, patientShareRial: r.patient_share_rial, patientSharePercent: r.patient_share_percent } : null,
      })), nextCursor: null };
    },
  }));
  return registry;
}

export function registerPatientInsuranceReferralQuery(registry) {
  const id = 'insurance.referral.directory.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Patient insurance referral query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'patient_insurance', maxExecutionMs: 4000, assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: async ({ client, actor, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((k) => !['patientId','includeInactive'].includes(k))) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      if (typeof criteria.patientId !== 'string' || !UUID.test(criteria.patientId)) throw new QueryAuthorizationError('INVALID_PATIENT_ID', 400);
      const includeInactive = criteria.includeInactive ?? false;
      if (typeof includeInactive !== 'boolean') throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      const result = await client.query(
        "SELECT r.id::text AS referral_id, r.patient_id::text AS patient_id, r.insurer_id::text AS insurer_id, i.name AS insurer_name, r.contract_id::text AS contract_id, c.contract_number, r.referral_number, r.policy_number, r.issued_date_jalali::text AS issued_date_jalali, r.expiry_date_jalali::text AS expiry_date_jalali, r.status, r.notes, r.created_at_utc FROM dr.patient_insurance_referrals r JOIN dr.insurers i ON i.id = r.insurer_id LEFT JOIN dr.insurance_contracts c ON c.id = r.contract_id WHERE r.patient_id = $1::uuid AND ($2::boolean OR r.status = 'active') AND ($3::boolean OR EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants us WHERE us.user_id = $4::uuid AND us.insurer_id = r.insurer_id)) ORDER BY r.expiry_date_gregorian DESC, r.created_at_utc DESC, r.id LIMIT $5",
        [criteria.patientId, includeInactive, actor?.isManager === true, actor.userId, page.limit],
      );
      return { items: result.rows.map((r) => ({ referralId: r.referral_id, patientId: r.patient_id, insurerId: r.insurer_id, insurerName: r.insurer_name, contractId: r.contract_id, contractNumber: r.contract_number, referralNumber: r.referral_number, policyNumber: r.policy_number, issuedDateJalali: r.issued_date_jalali, expiryDateJalali: r.expiry_date_jalali, status: r.status, notes: r.notes, createdAt: r.created_at_utc })), nextCursor: null };
    },
  }));
  return registry;
}
