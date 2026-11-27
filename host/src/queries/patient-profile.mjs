import { QueryAuthorizationError } from '../security/query-authorization.mjs';

const QUERY_ID = 'patient.profile.view';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeCriteria(criteria) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype) {
    throw new QueryAuthorizationError('QUERY_CRITERIA_OBJECT_REQUIRED', 400);
  }
  for (const key of Object.keys(criteria)) {
    if (!['patientId', 'fileNumber'].includes(key)) {
      throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
    }
  }
  const patientId = criteria.patientId === undefined ? null : criteria.patientId;
  const fileNumber = criteria.fileNumber === undefined ? null : criteria.fileNumber;
  if ((patientId === null) === (fileNumber === null)) {
    throw new QueryAuthorizationError('PATIENT_IDENTIFIER_REQUIRED', 400);
  }
  if (patientId !== null && (typeof patientId !== 'string' || !UUID_PATTERN.test(patientId))) {
    throw new QueryAuthorizationError('INVALID_PATIENT_ID', 400);
  }
  if (fileNumber !== null && (typeof fileNumber !== 'string'
    || !/^[1-9][0-9]{0,18}$/.test(fileNumber) || BigInt(fileNumber) > 9223372036854775807n)) {
    throw new QueryAuthorizationError('INVALID_FILE_NUMBER', 400);
  }
  return { patientId, fileNumber };
}

/** Full demographic profile only; clinical, financial and Mode-D data are separate permissions. */
export function registerPatientProfileQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) {
    throw new TypeError('A query registry without a patient-profile entry is required.');
  }
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID,
    resource: 'patient_profile',
    maxExecutionMs: 3000,
    assertScope: async () => true,
    query: async ({ client, criteria }) => {
      const normalized = normalizeCriteria(criteria);
      const result = await client.query(
        'SELECT id::text AS patient_id, file_number::text AS file_number, ' +
        'national_id_normalized AS national_id, first_name, last_name, father_name, ' +
        'birth_date_jalali::text AS birth_date_jalali, birth_date_gregorian::text AS birth_date_gregorian, gender, phone, mobile, address, ' +
        'organization_name, job, education, marital_status, acquaintance, referrer, ' +
        'primary_doctor_id::text AS primary_doctor_id, imaging_handed_to_reception, ' +
        'registration_date_jalali::text AS registration_date_jalali, registration_date_gregorian::text AS registration_date_gregorian, is_active, notes ' +
        'FROM dr.patients WHERE ' +
        '($1::uuid IS NOT NULL AND id = $1::uuid) OR ' +
        '($2::bigint IS NOT NULL AND file_number = $2::bigint) LIMIT 2',
        [normalized.patientId, normalized.fileNumber],
      );
      if (result.rowCount > 1) {
        throw new QueryAuthorizationError('PATIENT_IDENTIFIER_NOT_UNIQUE', 500);
      }
      return {
        items: result.rows.map((row) => ({
          patientId: row.patient_id,
          fileNumber: row.file_number,
          nationalId: row.national_id,
          firstName: row.first_name,
          lastName: row.last_name,
          fatherName: row.father_name,
          birthDateJalali: row.birth_date_jalali,
          birthDateGregorian: row.birth_date_gregorian,
          gender: row.gender,
          phone: row.phone,
          mobile: row.mobile,
          address: row.address,
          organizationName: row.organization_name,
          job: row.job,
          education: row.education,
          maritalStatus: row.marital_status,
          acquaintance: row.acquaintance,
          referrer: row.referrer,
          primaryDoctorId: row.primary_doctor_id,
          imagingHandedToReception: row.imaging_handed_to_reception,
          registrationDateJalali: row.registration_date_jalali,
          registrationDateGregorian: row.registration_date_gregorian,
          isActive: row.is_active,
          notes: row.notes,
        })),
        nextCursor: null,
      };
    },
  }));
  return registry;
}
