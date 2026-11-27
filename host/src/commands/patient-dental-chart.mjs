import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { hasPatientResourceScope } from '../security/resource-scope.mjs';

const COMMAND_ID = 'patient.dental_chart.edit';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SURFACES = new Set(['M', 'D', 'B', 'L', 'O', 'I']);
const STATES = new Set(['sound', 'caries', 'restored', 'missing', 'sealed', 'planned', 'treated', 'fractured', 'extracted']);

function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }

function validToothSurface(toothNumber, surfaceCode) {
  if (!Number.isInteger(toothNumber)) return false;
  const quadrant = Math.floor(toothNumber / 10);
  const position = toothNumber % 10;
  const permanent = quadrant >= 1 && quadrant <= 4 && position >= 1 && position <= 8;
  const primary = quadrant >= 5 && quadrant <= 8 && position >= 1 && position <= 5;
  if (!permanent && !primary) return false;
  if (surfaceCode === 'O') return position >= 4;
  if (surfaceCode === 'I') return position <= 3;
  return SURFACES.has(surfaceCode);
}

export function normalizeDentalChartPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('INVALID_DENTAL_CHART_PAYLOAD');
  if (Object.keys(payload).some((key) => !['patientId', 'surfaces'].includes(key))) {
    fail('UNEXPECTED_DENTAL_CHART_FIELD');
  }
  if (typeof payload.patientId !== 'string' || !UUID_PATTERN.test(payload.patientId)) fail('INVALID_PATIENT_ID');
  if (!Array.isArray(payload.surfaces) || payload.surfaces.length < 1 || payload.surfaces.length > 160) {
    fail('INVALID_DENTAL_CHART_SURFACES');
  }
  const seen = new Set();
  const surfaces = payload.surfaces.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || Object.getPrototypeOf(item) !== Object.prototype
      || Object.keys(item).some((key) => !['toothNumber', 'surfaceCode', 'surfaceState'].includes(key))
      || !Number.isInteger(item.toothNumber)
      || typeof item.surfaceCode !== 'string' || !SURFACES.has(item.surfaceCode)
      || !validToothSurface(item.toothNumber, item.surfaceCode)
      || typeof item.surfaceState !== 'string' || !STATES.has(item.surfaceState)) {
      fail('INVALID_DENTAL_CHART_SURFACE');
    }
    const key = item.toothNumber + ':' + item.surfaceCode;
    if (seen.has(key)) fail('DUPLICATE_DENTAL_CHART_SURFACE');
    seen.add(key);
    return {
      toothNumber: item.toothNumber,
      surfaceCode: item.surfaceCode,
      surfaceState: item.surfaceState,
    };
  });
  return { patientId: payload.patientId, surfaces };
}

export async function editPatientDentalChart({ client, actor, payload }) {
  const normalized = normalizeDentalChartPayload(payload);
  if (!(await hasPatientResourceScope(client, actor, normalized.patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const result = await client.query(
    'INSERT INTO dr.patient_dental_chart_surfaces ' +
    '(patient_id, tooth_number, surface_code, surface_state, last_changed_by_user_id, last_changed_at_utc) ' +
    'SELECT $1::uuid, x.tooth_number, x.surface_code, x.surface_state, $3::uuid, clock_timestamp() ' +
    'FROM jsonb_to_recordset($2::jsonb) AS x(tooth_number smallint, surface_code text, surface_state text) ' +
    'ON CONFLICT (patient_id, tooth_number, surface_code) DO UPDATE SET ' +
    'surface_state = EXCLUDED.surface_state, last_changed_by_user_id = EXCLUDED.last_changed_by_user_id, ' +
    'last_changed_at_utc = EXCLUDED.last_changed_at_utc RETURNING tooth_number',
    [normalized.patientId, JSON.stringify(normalized.surfaces.map((surface) => ({
      tooth_number: surface.toothNumber,
      surface_code: surface.surfaceCode,
      surface_state: surface.surfaceState,
    }))), actor.userId],
  );
  if (result.rowCount !== normalized.surfaces.length) fail('PATIENT_NOT_FOUND', 404);
  return { entityId: normalized.patientId, updatedSurfaces: result.rowCount };
}

export function registerPatientDentalChartCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) {
    throw new TypeError('A command registry without a dental-chart command is required.');
  }
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID,
    entityType: 'patient',
    resource: 'patient_dental_chart',
    maxExecutionMs: 5000,
    assertScope: async () => true,
    operation: editPatientDentalChart,
  }));
  return registry;
}
