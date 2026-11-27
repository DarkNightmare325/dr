import { QueryAuthorizationError } from '../security/query-authorization.mjs';
const QUERY_ID = 'insurance.directory.view';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function registerInsuranceDirectoryQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) throw new TypeError('Insurance query registry collision.');
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID, resource: 'insurance_catalog', maxExecutionMs: 4000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    query: async ({ client, criteria }) => {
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
        'v.effective_from_jalali::text AS tariff_effective_from_jalali, ' +
        'l.id::text AS tariff_line_id, l.tariff_type, l.service_code, l.service_name, ' +
        'l.free_price_rial::text AS free_price_rial, l.contract_price_rial::text AS contract_price_rial, ' +
        'l.insurer_share_rial::text AS insurer_share_rial, l.insurer_share_percent::text AS insurer_share_percent, ' +
        'l.patient_share_rial::text AS patient_share_rial, l.patient_share_percent::text AS patient_share_percent ' +
        'FROM dr.insurers i LEFT JOIN dr.insurance_contracts c ON c.insurer_id = i.id ' +
        'LEFT JOIN dr.tariff_versions v ON v.insurer_id = i.id AND (c.id IS NULL OR v.contract_id = c.id OR v.contract_id IS NULL) ' +
        'LEFT JOIN dr.tariff_lines l ON l.tariff_version_id = v.id ' +
        'WHERE ($1::uuid IS NULL OR i.id = $1::uuid) AND ($2::boolean OR i.status = \'active\') ' +
        'ORDER BY i.normalized_name, c.effective_from_jalali DESC NULLS LAST, v.version_order DESC NULLS LAST, l.service_code NULLS FIRST',
        [insurerId, includeInactive],
      );
      return { items: result.rows.map((r) => ({
        insurerId: r.insurer_id, name: r.name, notes: r.notes, status: r.status,
        contract: r.contract_id ? { contractId: r.contract_id, contractNumber: r.contract_number, effectiveFromJalali: r.effective_from_jalali, expiryDateJalali: r.expiry_date_jalali, status: r.contract_status } : null,
        tariffVersion: r.tariff_version_id ? { tariffVersionId: r.tariff_version_id, label: r.version_label, order: r.version_order, status: r.tariff_status, effectiveFromJalali: r.tariff_effective_from_jalali } : null,
        tariffLine: r.tariff_line_id ? { tariffLineId: r.tariff_line_id, tariffType: r.tariff_type, serviceCode: r.service_code, serviceName: r.service_name,
          freePriceRial: r.free_price_rial, contractPriceRial: r.contract_price_rial, insurerShareRial: r.insurer_share_rial,
          insurerSharePercent: r.insurer_share_percent, patientShareRial: r.patient_share_rial, patientSharePercent: r.patient_share_percent } : null,
      })), nextCursor: null };
    },
  }));
  return registry;
}
