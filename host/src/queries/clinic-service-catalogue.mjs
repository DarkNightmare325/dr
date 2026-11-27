import { QueryAuthorizationError } from '../security/query-authorization.mjs';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function registerClinicServiceDirectoryQuery(registry) {
  const id = 'clinic_service.directory.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Clinic service query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, resource: 'clinic_service_catalogue', maxExecutionMs: 4000, assertScope: async () => true,
    query: async ({ client, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria) || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((k) => !['serviceId','search','includeInactive'].includes(k))) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      const serviceId = criteria.serviceId ?? null;
      if (serviceId !== null && (typeof serviceId !== 'string' || !UUID.test(serviceId))) throw new QueryAuthorizationError('INVALID_SERVICE_ID', 400);
      const search = criteria.search ?? null;
      if (search !== null && (typeof search !== 'string' || search.length > 120 || /[\u0000-\u001f\u007f]/.test(search))) throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      const includeInactive = criteria.includeInactive ?? false;
      if (typeof includeInactive !== 'boolean') throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
      const result = await client.query(
        'SELECT s.id::text AS service_id, s.service_code, s.service_name, s.category, s.description, s.status, ' +
        'v.id::text AS version_id, v.version_number, v.version_label, v.status AS version_status, ' +
        'v.effective_from_jalali::text AS effective_from_jalali, v.effective_to_jalali::text AS effective_to_jalali, ' +
        'v.effective_from_gregorian::text AS effective_from_gregorian, v.effective_to_gregorian::text AS effective_to_gregorian, ' +
        'p.id::text AS price_id, p.price_label, p.price_rial::text AS price_rial ' +
        'FROM dr.clinic_services s LEFT JOIN dr.clinic_service_tariff_versions v ON v.service_id = s.id ' +
        'LEFT JOIN dr.clinic_service_tariff_prices p ON p.tariff_version_id = v.id ' +
        'WHERE ($1::uuid IS NULL OR s.id = $1::uuid) AND ($2::text IS NULL OR s.service_code ILIKE $2 OR s.service_name ILIKE $2 OR COALESCE(s.category, \'\') ILIKE $2) ' +
        'AND ($3::boolean OR s.status = \'active\') ORDER BY lower(s.service_name), v.version_number DESC NULLS LAST, p.price_label LIMIT $4',
        [serviceId, search ? '%' + search.trim() + '%' : null, includeInactive, Math.min(page.limit, 200)],
      );
      const grouped = new Map();
      for (const r of result.rows) {
        let item = grouped.get(r.service_id);
        if (!item) {
          item = { serviceId: r.service_id, serviceCode: r.service_code, serviceName: r.service_name, category: r.category, description: r.description, status: r.status, tariffVersions: [] };
          grouped.set(r.service_id, item);
        }
        if (r.version_id) {
          let version = item.tariffVersions.find((x) => x.tariffVersionId === r.version_id);
          if (!version) {
            version = { tariffVersionId: r.version_id, versionNumber: r.version_number, versionLabel: r.version_label, status: r.version_status, effectiveFromJalali: r.effective_from_jalali, effectiveToJalali: r.effective_to_jalali, effectiveFromGregorian: r.effective_from_gregorian, effectiveToGregorian: r.effective_to_gregorian, prices: [] };
            item.tariffVersions.push(version);
          }
          if (r.price_id) version.prices.push({ priceId: r.price_id, label: r.price_label, priceRial: r.price_rial });
        }
      }
      return { items: [...grouped.values()], nextCursor: null };
    },
  }));
  return registry;
}
