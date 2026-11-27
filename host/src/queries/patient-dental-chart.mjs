import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';

const QUERY_ID = 'patient.dental_chart.view';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeCriteria(criteria) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype
    || Object.keys(criteria).some((key) => key !== 'patientId')) {
    throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
  }
  if (typeof criteria.patientId !== 'string' || !UUID_PATTERN.test(criteria.patientId)) {
    throw new QueryAuthorizationError('INVALID_PATIENT_ID', 400);
  }
  return criteria.patientId;
}

export function registerPatientDentalChartQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) {
    throw new TypeError('A query registry without a dental-chart entry is required.');
  }
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID,
    resource: 'patient_dental_chart',
    maxExecutionMs: 3000,
    assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: async ({ client, criteria }) => {
      const patientId = normalizeCriteria(criteria);
      const result = await client.query(
        'SELECT patient_id::text AS patient_id, tooth_number, surface_code, surface_state, ' +
        'last_changed_by_user_id::text AS changed_by, last_changed_at_utc ' +
        'FROM dr.patient_dental_chart_surfaces WHERE patient_id = $1::uuid ' +
        'ORDER BY tooth_number ASC, surface_code ASC',
        [patientId],
      );
      return {
        items: [{
          patientId,
          surfaces: result.rows.map((row) => ({
            toothNumber: row.tooth_number,
            surfaceCode: row.surface_code,
            surfaceState: row.surface_state,
            changedBy: row.changed_by,
            changedAtUtc: row.last_changed_at_utc?.toISOString?.() ?? null,
          })),
        }],
        nextCursor: null,
      };
    },
  }));
  return registry;
}
