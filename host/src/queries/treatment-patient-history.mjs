import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';

const QUERY_ID = 'treatment.patient_history.view';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function registerTreatmentPatientHistoryQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) throw new TypeError('Treatment query registry collision.');
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID, resource: 'treatment_history', maxExecutionMs: 4000,
    assertScope: async ({ client, actor, criteria }) => hasPatientResourceScope(client, actor, criteria?.patientId),
    query: async ({ client, actor, criteria }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.keys(criteria).some((key) => key !== 'patientId')
        || typeof criteria.patientId !== 'string' || !UUID.test(criteria.patientId)) {
        throw new QueryAuthorizationError('INVALID_TREATMENT_HISTORY_CRITERIA', 400);
      }
      const result = await client.query(
        'SELECT t.id::text AS treatment_id, t.performed_service_code, t.performed_service_name_snapshot, ' +
        't.service_date_jalali::text AS service_date_jalali, t.service_date_gregorian, t.local_time::text AS local_time, ' +
        't.treatment_mode, t.clinical_notes, t.status, t.creator_label_snapshot, ' +
        't.created_at_utc, d.full_name AS doctor_name, a.full_name AS assistant_name, ' +
        'COALESCE(jsonb_agg(jsonb_build_object(\'toothNumber\', s.tooth_number, \'surfaceCode\', s.surface_code)) ' +
        'FILTER (WHERE s.treatment_id IS NOT NULL), \'[]\'::jsonb) AS surfaces ' +
        'FROM dr.treatment_events t JOIN dr.staff_members d ON d.id = t.doctor_staff_id ' +
        'LEFT JOIN dr.staff_members a ON a.id = t.assistant_staff_id ' +
        'LEFT JOIN dr.treatment_surfaces s ON s.treatment_id = t.id ' +
        'WHERE t.patient_id = $1::uuid AND t.status = \'performed\' ' +
        'AND ($2::boolean OR (t.treatment_mode <> \'D\' AND t.hidden_from_reception = FALSE)) ' +
        'GROUP BY t.id, d.full_name, a.full_name ORDER BY t.service_date_gregorian DESC, t.created_at_utc DESC LIMIT 100',
        [criteria.patientId, actor?.isManager === true],
      );
      return { items: result.rows.map((row) => ({
        treatmentId: row.treatment_id, serviceCode: row.performed_service_code,
        serviceName: row.performed_service_name_snapshot, serviceDateJalali: row.service_date_jalali,
        localTime: row.local_time, mode: row.treatment_mode, clinicalNotes: row.clinical_notes,
        status: row.status, doctorName: row.doctor_name, assistantName: row.assistant_name,
        registeredBy: row.creator_label_snapshot, createdAtUtc: row.created_at_utc.toISOString(),
        surfaces: row.surfaces,
      })), nextCursor: null };
    },
  }));
  return registry;
}
