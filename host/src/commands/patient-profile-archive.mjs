import { CommandAuthorizationError } from '../security/command-authorization.mjs';

const COMMAND_ID = 'patient.profile.archive';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

export async function archivePatientProfile({ client, payload }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('INVALID_PATIENT_ARCHIVE_PAYLOAD');
  if (Object.keys(payload).some((key) => !['patientId', 'reason'].includes(key))) {
    fail('UNEXPECTED_PATIENT_ARCHIVE_FIELD');
  }
  const { patientId, reason } = payload;
  if (typeof patientId !== 'string' || !UUID_PATTERN.test(patientId)) fail('INVALID_PATIENT_ID');
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.trim().length > 500
    || /[\u0000-\u001f\u007f]/.test(reason)) fail('ARCHIVE_REASON_REQUIRED');

  const result = await client.query(
    'UPDATE dr.patients SET is_active = FALSE, updated_at_utc = clock_timestamp() ' +
    'WHERE id = $1::uuid AND is_active = TRUE ' +
    'RETURNING id::text AS patient_id, file_number::text AS file_number',
    [patientId],
  );
  if (result.rowCount !== 1) {
    const existing = await client.query(
      'SELECT is_active FROM dr.patients WHERE id = $1::uuid',
      [patientId],
    );
    if (existing.rowCount === 0) fail('PATIENT_NOT_FOUND', 404);
    fail('PATIENT_ALREADY_ARCHIVED', 409);
  }
  return {
    entityId: result.rows[0].patient_id,
    fileNumber: result.rows[0].file_number,
    archived: true,
    reason: reason.trim(),
  };
}

export function registerPatientProfileArchiveCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) {
    throw new TypeError('A command registry without a patient-archive entry is required.');
  }
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID,
    entityType: 'patient',
    resource: 'patient_profile',
    maxExecutionMs: 5000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: archivePatientProfile,
  }));
  return registry;
}
