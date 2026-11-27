import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';

const QUERY_ID = 'patient.medical_history.view';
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

export function registerPatientMedicalHistoryQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) {
    throw new TypeError('A query registry without a medical-history entry is required.');
  }
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID,
    resource: 'patient_medical_history',
    maxExecutionMs: 3000,
    assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: async ({ client, criteria }) => {
      const patientId = normalizeCriteria(criteria);
      const result = await client.query(
        'SELECT patient_id::text AS patient_id, allergies, chronic_conditions, medications, ' +
        'notes, updated_at_utc, updated_by::text AS updated_by ' +
        'FROM dr.patient_medical_history WHERE patient_id = $1::uuid',
        [patientId],
      );
      if (result.rowCount === 0) {
        return {
          items: [{
            patientId, allergies: [], chronicConditions: [], medications: [],
            notes: null, updatedAtUtc: null, updatedBy: null,
          }],
          nextCursor: null,
        };
      }
      const row = result.rows[0];
      return {
        items: [{
          patientId: row.patient_id,
          allergies: row.allergies,
          chronicConditions: row.chronic_conditions,
          medications: row.medications,
          notes: row.notes,
          updatedAtUtc: row.updated_at_utc?.toISOString?.() ?? null,
          updatedBy: row.updated_by,
        }],
        nextCursor: null,
      };
    },
  }));
  return registry;
}
