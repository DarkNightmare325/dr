import { QueryAuthorizationError } from '../security/query-authorization.mjs';

const QUERY_ID = 'patient.directory.search';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_BIGINT = 9_223_372_036_854_775_807n;

export function normalizePatientSearchTerm(value) {
  if (typeof value !== 'string' || value.length > 80
    || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
  }
  const normalized = value.normalize('NFKC')
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200b\u200c\u200e\u200f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  if (normalized.length > 80) {
    throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
  }
  return normalized || null;
}

function normalizeCriteria(criteria) {
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
    || Object.getPrototypeOf(criteria) !== Object.prototype) {
    throw new QueryAuthorizationError('QUERY_CRITERIA_OBJECT_REQUIRED', 400);
  }
  for (const key of Object.keys(criteria)) {
    if (key !== 'search' && key !== 'includeArchived') {
      throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
    }
  }
  const search = criteria.search === undefined ? null : normalizePatientSearchTerm(criteria.search);
  const includeArchived = criteria.includeArchived === undefined ? false : criteria.includeArchived;
  if (typeof includeArchived !== 'boolean') {
    throw new QueryAuthorizationError('INVALID_QUERY_CRITERIA', 400);
  }
  return {
    search,
    digitsOnlySearch: search !== null && /^[0-9+().\s-]+$/.test(search) ? search.replace(/[^0-9]/g, '') : '',
    includeArchived,
  };
}

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({
    version: 1,
    fileNumber: String(row.file_number),
    patientId: row.patient_id,
  }), 'utf8').toString('base64url');
}

function decodeCursor(value) {
  if (value === null) return null;
  let decoded;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    decoded = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value) {
      throw new Error('Non-canonical cursor.');
    }
  } catch {
    throw new QueryAuthorizationError('INVALID_QUERY_CURSOR', 400);
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
    || Object.keys(decoded).sort().join(',') !== 'fileNumber,patientId,version'
    || decoded.version !== 1
    || typeof decoded.fileNumber !== 'string'
    || !/^[1-9][0-9]{0,18}$/.test(decoded.fileNumber)
    || BigInt(decoded.fileNumber) > MAX_BIGINT
    || typeof decoded.patientId !== 'string'
    || !UUID_PATTERN.test(decoded.patientId)) {
    throw new QueryAuthorizationError('INVALID_QUERY_CURSOR', 400);
  }
  return decoded;
}

/**
 * This directory projection is authorized by the exact assignable
 * patient.directory.search permission. It does not grant profile or clinical access.
 */
export function registerPatientDirectoryQuery(registry) {
  if (!(registry instanceof Map) || registry.has(QUERY_ID)) {
    throw new TypeError('A query registry without a patient-directory entry is required.');
  }
  registry.set(QUERY_ID, Object.freeze({
    permissionId: QUERY_ID,
    resource: 'patient_directory',
    maxExecutionMs: 3000,
    assertScope: async () => true,
    query: async ({ client, actor, criteria, page }) => {
      const normalized = normalizeCriteria(criteria);
      const cursor = decodeCursor(page.cursor);
      const result = await client.query(
        'SELECT id::text AS patient_id, file_number::text AS file_number, ' +
        'first_name, last_name, phone, mobile, ' +
        'registration_date_jalali::text AS registration_date_jalali, is_active ' +
        'FROM dr.patients ' +
        'WHERE ($1::boolean = TRUE OR is_active = TRUE) ' +
        'AND ($2::text IS NULL OR ' +
        'strpos(file_number::text, $2) > 0 OR ' +
        'strpos(COALESCE(national_id_normalized, CHR(32)), $2) > 0 OR ' +
        '(length($3::text) > 0 AND (strpos(mobile_search, $3) > 0 OR strpos(phone_search, $3) > 0)) OR ' +
        'strpos(first_name_normalized || CHR(32) || last_name_normalized, $2) > 0 OR ' +
        'strpos(last_name_normalized || CHR(32) || first_name_normalized, $2) > 0) ' +
        'AND ($4::text IS NULL OR file_number > $4::bigint ' +
        'OR (file_number = $4::bigint AND id > $5::uuid)) ' +
        'AND ($6::boolean OR EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps ' +
        'WHERE ps.user_id = $7::uuid AND ps.patient_id = dr.patients.id) ' +
        'OR EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds ' +
        'WHERE ds.user_id = $7::uuid AND ds.doctor_staff_id = dr.patients.primary_doctor_id)) ' +
        'ORDER BY file_number ASC, id ASC LIMIT $8',
        [
          normalized.includeArchived,
          normalized.search,
          normalized.digitsOnlySearch,
          cursor?.fileNumber ?? null,
          cursor?.patientId ?? null,
          actor?.isManager === true,
          actor.userId,
          page.limit + 1,
        ],
      );
      const hasMore = result.rows.length > page.limit;
      const visible = result.rows.slice(0, page.limit);
      return {
        items: visible.map((row) => ({
          patientId: row.patient_id,
          fileNumber: row.file_number,
          firstName: row.first_name,
          lastName: row.last_name,
          phone: row.phone,
          mobile: row.mobile,
          registrationDateJalali: row.registration_date_jalali,
          isActive: row.is_active,
        })),
        nextCursor: hasMore ? encodeCursor(visible[visible.length - 1]) : null,
      };
    },
  }));
  return registry;
}
