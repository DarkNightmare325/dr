import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasPatientResourceScope, hasDoctorResourceScope } from '../security/resource-scope.mjs';
import { assertPatientProfileOptionValues } from '../patient-profile-option-validation.mjs';

const COMMAND_ID = 'patient.profile.edit';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FIELD_MAP = Object.freeze({
  firstName: ['first_name', 120, true],
  lastName: ['last_name', 120, true],
  nationalId: ['national_id_normalized', 10, true],
  fatherName: ['father_name', 120, false],
  birthDateJalali: ['birth_date_jalali', 24, false],
  gender: ['gender', 12, false],
  phone: ['phone', 40, false],
  mobile: ['mobile', 40, false],
  address: ['address', 1500, false],
  organizationName: ['organization_name', 160, false],
  job: ['job', 160, false],
  education: ['education', 120, false],
  maritalStatus: ['marital_status', 80, false],
  acquaintance: ['acquaintance', 200, false],
  referrer: ['referrer', 200, false],
  primaryDoctorId: ['primary_doctor_id', 36, false],
  imagingHandedToReception: ['imaging_handed_to_reception', 0, false],
  notes: ['notes', 4000, false],
});

function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function normalizeDigits(value) {
  return value.normalize('NFKC')
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

export function normalizePatientEditPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('PATIENT_PAYLOAD_OBJECT_REQUIRED');
  const keys = Object.keys(payload);
  if (keys.length === 0) fail('EMPTY_PATIENT_UPDATE');
  for (const key of keys) if (!Object.hasOwn(FIELD_MAP, key)) fail('UNEXPECTED_PATIENT_FIELD');

  const values = {};
  for (const key of keys) {
    const [column, maxLength, required] = FIELD_MAP[key];
    let value = payload[key];
    if (key === 'imagingHandedToReception') {
      if (typeof value !== 'boolean') fail('INVALID_IMAGING_HANDOFF');
    } else if (key === 'nationalId') {
      if (typeof value !== 'string' || value.length > 32) fail('INVALID_NATIONAL_ID');
      value = normalizeDigits(value).replace(/[\s-]/g, '');
      if (!/^[0-9]{10}$/.test(value)) fail('INVALID_NATIONAL_ID');
    } else if (key === 'primaryDoctorId') {
      if (value === '') value = null;
      if (value !== null && (typeof value !== 'string' || !UUID_PATTERN.test(value))) fail('INVALID_PRIMARY_DOCTOR');
    } else if (key === 'birthDateJalali') {
      if (value !== null && value !== '') {
        if (typeof value !== 'string' || value.length > 24) fail('INVALID_BIRTH_DATE');
        try { value = normalizeJalaliDateInput(value); } catch { fail('INVALID_BIRTH_DATE'); }
      } else value = null;
    } else {
      if (value !== null && typeof value !== 'string') fail('INVALID_' + key.toUpperCase());
      if (typeof value === 'string') {
        value = value.normalize('NFC').trim();
        if (value.length > maxLength || /[\u0000-\u001f\u007f]/.test(value)) fail('INVALID_' + key.toUpperCase());
        if (required && value.length === 0) fail('INVALID_' + key.toUpperCase());
        if (value.length === 0 && !required) value = null;
      } else if (required) fail('INVALID_' + key.toUpperCase());
    }
    if (key === 'gender') {
      if (value === null) value = '';
      if (!['مرد', 'زن', ''].includes(value)) fail('INVALID_GENDER');
    }
    values[column] = value;
    if (key === 'birthDateJalali') values.birth_date_gregorian = value === null ? null : jalaliToGregorianIsoDate(value);
  }
  return values;
}

export async function editPatientProfile({ client, actor, payload }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('PATIENT_PAYLOAD_OBJECT_REQUIRED');
  const { patientId, ...profileChanges } = payload;
  if (typeof patientId !== 'string' || !UUID_PATTERN.test(patientId)) fail('INVALID_PATIENT_ID');
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const values = normalizePatientEditPayload(profileChanges);
  const optionFields = ['education', 'marital_status', 'acquaintance'];
  if (optionFields.some((field) => Object.hasOwn(values, field) && values[field] !== null)) {
    const current = await client.query(
      'SELECT education, marital_status, acquaintance FROM dr.patients WHERE id = $1::uuid FOR UPDATE',
      [patientId],
    );
    if (current.rowCount !== 1) fail('PATIENT_NOT_FOUND', 404);
    await assertPatientProfileOptionValues(client, {
      education: values.education,
      maritalStatus: values.marital_status,
      acquaintance: values.acquaintance,
    }, { currentValues: current.rows[0] });
  }
  if (Object.hasOwn(values, 'primary_doctor_id') && values.primary_doctor_id !== null
    && !(await hasDoctorResourceScope(client, actor, values.primary_doctor_id))) fail('RESOURCE_SCOPE_DENIED', 403);
  const entries = Object.entries(values);
  const assignments = entries.map(([column], index) => `"${column}" = $${index + 1}`);
  const params = entries.map(([, value]) => value);
  params.push(patientId);
  try {
    const result = await client.query(
      'UPDATE dr.patients SET ' + assignments.join(', ') +
      ', updated_at_utc = clock_timestamp() WHERE id = $' + params.length + '::uuid ' +
      'RETURNING id::text AS patient_id, file_number::text AS file_number, ' +
      'first_name, last_name, national_id_normalized AS national_id',
      params,
    );
    if (result.rowCount !== 1) fail('PATIENT_NOT_FOUND', 404);
    const row = result.rows[0];
    return {
      entityId: row.patient_id,
      fileNumber: row.file_number,
      firstName: row.first_name,
      lastName: row.last_name,
      nationalId: row.national_id,
    };
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'patients_national_id_unique') {
      fail('PATIENT_NATIONAL_ID_EXISTS', 409);
    }
    if (error?.code === '23503' && error.constraint === 'patients_primary_doctor_id_fkey') {
      fail('INVALID_PRIMARY_DOCTOR');
    }
    throw error;
  }
}

export function registerPatientProfileEditCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) {
    throw new TypeError('A command registry without a patient-edit entry is required.');
  }
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID,
    entityType: 'patient',
    resource: 'patient_profile',
    maxExecutionMs: 5000,
    assertScope: async () => true,
    operation: editPatientProfile,
  }));
  return registry;
}
