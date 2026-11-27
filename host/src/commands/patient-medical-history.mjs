import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';

const COMMAND_ID = 'patient.medical_history.edit';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ARRAY_FIELDS = Object.freeze(['allergies', 'chronicConditions', 'medications']);

function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }

function normalizeStringArray(value, field) {
  if (!Array.isArray(value) || value.length > 100) fail('INVALID_' + field.toUpperCase());
  const result = value.map((item) => {
    if (typeof item !== 'string') fail('INVALID_' + field.toUpperCase());
    const normalized = item.normalize('NFC').trim();
    if (normalized.length < 1 || normalized.length > 500 || /[\u0000-\u001f\u007f]/.test(normalized)) {
      fail('INVALID_' + field.toUpperCase());
    }
    return normalized;
  });
  if (new Set(result).size !== result.length) fail('DUPLICATE_' + field.toUpperCase());
  return result;
}

export function normalizeMedicalHistoryPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('INVALID_MEDICAL_HISTORY_PAYLOAD');
  const allowed = new Set(['patientId', ...ARRAY_FIELDS, 'notes']);
  if (Object.keys(payload).some((key) => !allowed.has(key))) fail('UNEXPECTED_MEDICAL_HISTORY_FIELD');
  if (typeof payload.patientId !== 'string' || !UUID_PATTERN.test(payload.patientId)) fail('INVALID_PATIENT_ID');
  const normalized = { patientId: payload.patientId };
  for (const field of ARRAY_FIELDS) {
    if (!Object.hasOwn(payload, field)) fail('MISSING_' + field.toUpperCase());
    normalized[field] = normalizeStringArray(payload[field], field);
  }
  if (payload.notes !== undefined && payload.notes !== null && typeof payload.notes !== 'string') {
    fail('INVALID_MEDICAL_HISTORY_NOTES');
  }
  normalized.notes = payload.notes == null || payload.notes.trim() === '' ? null : payload.notes.normalize('NFC').trim();
  if (normalized.notes?.length > 8000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(normalized.notes ?? '')) {
    fail('INVALID_MEDICAL_HISTORY_NOTES');
  }
  return normalized;
}

export async function editPatientMedicalHistory({ client, actor, payload }) {
  const normalized = normalizeMedicalHistoryPayload(payload);
  if (!(await hasPatientResourceScope(client, actor, normalized.patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const result = await client.query(
    'INSERT INTO dr.patient_medical_history ' +
    '(patient_id, allergies, chronic_conditions, medications, notes, updated_by, updated_at_utc) ' +
    'VALUES ($1::uuid, $2::jsonb, $3::jsonb, $4::jsonb, $5, $6::uuid, clock_timestamp()) ' +
    'ON CONFLICT (patient_id) DO UPDATE SET allergies = EXCLUDED.allergies, ' +
    'chronic_conditions = EXCLUDED.chronic_conditions, medications = EXCLUDED.medications, ' +
    'notes = EXCLUDED.notes, updated_by = EXCLUDED.updated_by, updated_at_utc = EXCLUDED.updated_at_utc ' +
    'RETURNING patient_id::text AS patient_id',
    [
      normalized.patientId,
      JSON.stringify(normalized.allergies),
      JSON.stringify(normalized.chronicConditions),
      JSON.stringify(normalized.medications),
      normalized.notes,
      actor.userId,
    ],
  );
  if (result.rowCount !== 1) fail('PATIENT_NOT_FOUND', 404);
  return { entityId: result.rows[0].patient_id, updated: true };
}

export function registerPatientMedicalHistoryCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) {
    throw new TypeError('A command registry without a medical-history command is required.');
  }
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID,
    entityType: 'patient',
    resource: 'patient_medical_history',
    maxExecutionMs: 5000,
    assertScope: async () => true,
    operation: editPatientMedicalHistory,
  }));
  return registry;
}
