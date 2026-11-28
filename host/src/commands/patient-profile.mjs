import { randomUUID } from 'node:crypto';
import { getCurrentJalaliDate, normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { hasDoctorResourceScope } from '../security/resource-scope.mjs';
import { assertPatientProfileOptionValues } from '../patient-profile-option-validation.mjs';

const COMMAND_ID = 'patient.profile.create';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_FIELDS = Object.freeze([
  'firstName',
  'lastName',
  'nationalId',
  'fatherName',
  'birthDateJalali',
  'gender',
  'phone',
  'mobile',
  'address',
  'organizationName',
  'job',
  'education',
  'maritalStatus',
  'acquaintance',
  'referrer',
  'primaryDoctorId',
  'imagingHandedToReception',
  'notes',
]);

function invalid(code = 'INVALID_PATIENT_INPUT') {
  throw new CommandAuthorizationError(code, 400);
}

function normalizeDigits(value) {
  return value.normalize('NFKC')
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
}

function textField(payload, key, { required = false, maxLength = 160, defaultValue = null } = {}) {
  const value = payload[key];
  if (value === undefined || value === null) {
    if (required) invalid('INVALID_' + key.replace(/[A-Z]/g, (letter) => '_' + letter.toUpperCase()).toUpperCase());
    return defaultValue;
  }
  if (typeof value !== 'string') invalid('INVALID_' + key.toUpperCase());
  const normalized = value.normalize('NFC').trim();
  if (normalized.length > maxLength || /[\u0000-\u001f\u007f]/.test(normalized)) {
    invalid('INVALID_' + key.toUpperCase());
  }
  if (required && normalized.length === 0) invalid('INVALID_' + key.toUpperCase());
  return normalized.length === 0 ? defaultValue : normalized;
}

export function normalizePatientCreatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) {
    invalid('PATIENT_PAYLOAD_OBJECT_REQUIRED');
  }
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_FIELDS.includes(key)) invalid('UNEXPECTED_PATIENT_FIELD');
  }

  const firstName = textField(payload, 'firstName', { required: true, maxLength: 120 });
  const lastName = textField(payload, 'lastName', { required: true, maxLength: 120 });
  const rawNationalId = payload.nationalId;
  if (typeof rawNationalId !== 'string' || rawNationalId.length > 32) {
    invalid('INVALID_NATIONAL_ID');
  }
  const nationalId = normalizeDigits(rawNationalId).replace(/[\s-]/g, '');
  if (!/^[0-9]{10}$/.test(nationalId)) invalid('INVALID_NATIONAL_ID');

  const gender = textField(payload, 'gender', { maxLength: 12, defaultValue: '' });
  if (!['', 'مرد', 'زن'].includes(gender)) invalid('INVALID_GENDER');

  let birthDateJalali = null;
  let birthDateGregorian = null;
  if (payload.birthDateJalali !== undefined && payload.birthDateJalali !== null
    && payload.birthDateJalali !== '') {
    if (typeof payload.birthDateJalali !== 'string' || payload.birthDateJalali.length > 24) {
      invalid('INVALID_BIRTH_DATE');
    }
    try {
      birthDateJalali = normalizeJalaliDateInput(payload.birthDateJalali);
      birthDateGregorian = jalaliToGregorianIsoDate(birthDateJalali);
    } catch {
      invalid('INVALID_BIRTH_DATE');
    }
  }

  const primaryDoctorId = payload.primaryDoctorId === undefined || payload.primaryDoctorId === null
    || payload.primaryDoctorId === '' ? null : payload.primaryDoctorId;
  if (primaryDoctorId !== null
    && (typeof primaryDoctorId !== 'string' || !UUID_PATTERN.test(primaryDoctorId))) {
    invalid('INVALID_PRIMARY_DOCTOR');
  }

  const imagingHandedToReception = payload.imagingHandedToReception === undefined
    ? false
    : payload.imagingHandedToReception;
  if (typeof imagingHandedToReception !== 'boolean') invalid('INVALID_IMAGING_HANDOFF');

  return Object.freeze({
    firstName,
    lastName,
    nationalId,
    fatherName: textField(payload, 'fatherName', { maxLength: 120 }),
    birthDateJalali,
    birthDateGregorian,
    gender,
    phone: textField(payload, 'phone', { maxLength: 40 }),
    mobile: textField(payload, 'mobile', { maxLength: 40, defaultValue: '' }),
    address: textField(payload, 'address', { maxLength: 1500 }),
    organizationName: textField(payload, 'organizationName', { maxLength: 160 }),
    job: textField(payload, 'job', { maxLength: 160 }),
    education: textField(payload, 'education', { maxLength: 120 }),
    maritalStatus: textField(payload, 'maritalStatus', { maxLength: 80 }),
    acquaintance: textField(payload, 'acquaintance', { maxLength: 200 }),
    referrer: textField(payload, 'referrer', { maxLength: 200 }),
    primaryDoctorId,
    imagingHandedToReception,
    notes: textField(payload, 'notes', { maxLength: 4000 }),
  });
}

async function createPatient({ client, actor, payload }) {
  const normalized = normalizePatientCreatePayload(payload);
  await assertPatientProfileOptionValues(client, normalized);
  if (normalized.primaryDoctorId
    && !(await hasDoctorResourceScope(client, actor, normalized.primaryDoctorId))) {
    throw new CommandAuthorizationError('RESOURCE_SCOPE_DENIED', 403);
  }

  const clinic = await client.query(
    'SELECT time_zone FROM dr.clinic_instance LIMIT 1',
  );
  if (clinic.rowCount !== 1 || typeof clinic.rows[0].time_zone !== 'string') {
    throw new CommandAuthorizationError('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }

  let registrationDateJalali;
  let registrationDateGregorian;
  try {
    registrationDateJalali = getCurrentJalaliDate({ timeZone: clinic.rows[0].time_zone });
    registrationDateGregorian = jalaliToGregorianIsoDate(registrationDateJalali);
  } catch {
    throw new CommandAuthorizationError('CLINIC_TIME_ZONE_INVALID', 500);
  }

  // Ensure a clinic counter exists even after controlled fixture resets or restore.
  // The migration seeds it at 1; allocation never relies on MAX(file_number) + 1.
  await client.query(
    "INSERT INTO dr.business_number_counters (counter_key, next_value) " +
    "VALUES ('patient_file_number', 1) ON CONFLICT (counter_key) DO NOTHING",
  );
  const allocated = await client.query(
    'UPDATE dr.business_number_counters ' +
    'SET next_value = next_value + 1, updated_at = clock_timestamp() ' +
    "WHERE counter_key = 'patient_file_number' AND next_value < 9223372036854775807 " +
    'RETURNING (next_value - 1)::text AS file_number',
  );
  if (allocated.rowCount !== 1) {
    throw new CommandAuthorizationError('PATIENT_FILE_NUMBER_EXHAUSTED', 409);
  }

  const patientId = randomUUID();
  let inserted;
  try {
    inserted = await client.query(
      'INSERT INTO dr.patients (' +
      'id, file_number, national_id_normalized, first_name, last_name, father_name, ' +
      'birth_date_jalali, birth_date_gregorian, gender, phone, mobile, address, organization_name, job, education, ' +
      'marital_status, acquaintance, referrer, primary_doctor_id, imaging_handed_to_reception, ' +
      'registration_date_jalali, registration_date_gregorian, notes' +
      ') VALUES (' +
      '$1::uuid, $2::bigint, $3, $4, $5, $6, $7::dr.jalali_date, $8::date, $9, $10, $11, $12, $13, ' +
      '$14, $15, $16, $17, $18, $19::uuid, $20, $21::dr.jalali_date, $22::date, $23' +
      ') RETURNING id::text AS patient_id, file_number::text AS file_number, ' +
      'registration_date_jalali::text AS registration_date_jalali, first_name, last_name',
      [
        patientId,
        allocated.rows[0].file_number,
        normalized.nationalId,
        normalized.firstName,
        normalized.lastName,
        normalized.fatherName,
        normalized.birthDateJalali,
        normalized.birthDateGregorian,
        normalized.gender,
        normalized.phone,
        normalized.mobile,
        normalized.address,
        normalized.organizationName,
        normalized.job,
        normalized.education,
        normalized.maritalStatus,
        normalized.acquaintance,
        normalized.referrer,
        normalized.primaryDoctorId,
        normalized.imagingHandedToReception,
        registrationDateJalali,
        registrationDateGregorian,
        normalized.notes,
      ],
    );
  } catch (error) {
    if (error?.code === '23505' && error.constraint === 'patients_national_id_unique') {
      throw new CommandAuthorizationError('PATIENT_NATIONAL_ID_EXISTS', 409);
    }
    if (error?.code === '23503' && error.constraint === 'patients_primary_doctor_id_fkey') {
      throw new CommandAuthorizationError('INVALID_PRIMARY_DOCTOR', 400);
    }
    throw error;
  }

  const row = inserted.rows[0];
  return {
    entityId: row.patient_id,
    fileNumber: row.file_number,
    registrationDateJalali: row.registration_date_jalali,
    firstName: row.first_name,
    lastName: row.last_name,
  };
}

export function registerPatientProfileCreateCommand(registry) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) {
    throw new TypeError('A command registry without a patient-create entry is required.');
  }
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID,
    entityType: 'patient',
    resource: 'patient_collection',
    maxExecutionMs: 5000,
    // The exact assignable patient.profile.create permission is the authority boundary.
    // The Identity API supplies this parsed payload before checking an idempotency replay.
    assertScope: async ({ actor, payload }) => actor?.isManager === true
      || (!!payload && typeof payload === 'object' && !Array.isArray(payload)),
    operation: createPatient,
  }));
  return registry;
}
