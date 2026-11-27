import { QueryAuthorizationError } from './query-authorization.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const FILE_NUMBER = /^[1-9][0-9]{0,18}$/;

function manager(actor) {
  return actor?.isManager === true;
}

export async function hasPatientResourceScope(client, actor, patientId) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)
    || typeof patientId !== 'string' || !UUID.test(patientId)) return false;
  const result = await client.query(
    'SELECT EXISTS (' +
      'SELECT 1 FROM dr.patients p WHERE p.id = $2::uuid AND (' +
        'EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps WHERE ps.user_id = $1::uuid AND ps.patient_id = p.id) OR ' +
        'EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id = $1::uuid AND ds.doctor_staff_id = p.primary_doctor_id)' +
      ')' +
    ') AS allowed',
    [actor.userId, patientId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasPatientIdentifierResourceScope(client, actor, criteria) {
  if (manager(actor)) return true;
  if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)) return false;
  const patientId = criteria.patientId ?? null;
  const fileNumber = criteria.fileNumber ?? null;
  if (patientId !== null && (typeof patientId !== 'string' || !UUID.test(patientId))) return false;
  if (fileNumber !== null && (typeof fileNumber !== 'string' || !FILE_NUMBER.test(fileNumber)
    || BigInt(fileNumber) > 9_223_372_036_854_775_807n)) return false;
  if ((patientId === null) === (fileNumber === null)
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)) return false;
  const result = await client.query(
    'SELECT EXISTS (' +
      'SELECT 1 FROM dr.patients p WHERE (($2::uuid IS NOT NULL AND p.id = $2::uuid) ' +
        'OR ($3::bigint IS NOT NULL AND p.file_number = $3::bigint)) AND (' +
        'EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps WHERE ps.user_id = $1::uuid AND ps.patient_id = p.id) OR ' +
        'EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id = $1::uuid AND ds.doctor_staff_id = p.primary_doctor_id)' +
      ')' +
    ') AS allowed',
    [actor.userId, patientId, fileNumber],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasInsurerResourceScope(client, actor, insurerId) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)
    || typeof insurerId !== 'string' || !UUID.test(insurerId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants ' +
    'WHERE user_id = $1::uuid AND insurer_id = $2::uuid) AS allowed',
    [actor.userId, insurerId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function assertPatientScopeOrDeny(client, actor, patientId) {
  const allowed = await hasPatientResourceScope(client, actor, patientId);
  if (!allowed) throw new QueryAuthorizationError('RESOURCE_SCOPE_DENIED', 403);
  return true;
}

export async function hasDoctorResourceScope(client, actor, doctorStaffId) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)
    || typeof doctorStaffId !== 'string' || !UUID.test(doctorStaffId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants WHERE user_id = $1::uuid AND doctor_staff_id = $2::uuid) AS allowed',
    [actor.userId, doctorStaffId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasAppointmentResourceScope(client, actor, appointmentId) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)
    || typeof appointmentId !== 'string' || !UUID.test(appointmentId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.appointments a WHERE a.id = $2::uuid AND (' +
      'EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds WHERE ds.user_id = $1::uuid AND ds.doctor_staff_id = a.doctor_staff_id) OR ' +
      '(a.patient_id IS NOT NULL AND (EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps WHERE ps.user_id = $1::uuid AND ps.patient_id = a.patient_id) ' +
      'OR EXISTS (SELECT 1 FROM dr.patients p JOIN dr.user_doctor_scope_grants ds ON ds.doctor_staff_id = p.primary_doctor_id ' +
      'WHERE p.id = a.patient_id AND ds.user_id = $1::uuid)))' +
    ')) AS allowed',
    [actor.userId, appointmentId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasOwnDoctorCommissionScope(client, actor, doctorStaffId) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)
    || typeof doctorStaffId !== 'string' || !UUID.test(doctorStaffId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.users u JOIN dr.user_doctor_scope_grants s ' +
      'ON s.user_id = u.user_id AND s.doctor_staff_id = u.staff_id ' +
      'WHERE u.user_id = $1::uuid AND u.staff_id = $2::uuid) AS allowed',
    [actor.userId, doctorStaffId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasStaffResourceScope(client, actor, staffId) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)
    || typeof staffId !== 'string' || !UUID.test(staffId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.user_staff_scope_grants WHERE user_id=$1::uuid AND staff_id=$2::uuid) AS allowed',
    [actor.userId, staffId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasAnyStaffResourceScope(client, actor) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.user_staff_scope_grants WHERE user_id=$1::uuid) AS allowed',
    [actor.userId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasAnyDoctorResourceScope(client, actor) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants WHERE user_id=$1::uuid) AS allowed',
    [actor.userId],
  );
  return result.rows?.[0]?.allowed === true;
}

export async function hasAnyPatientOrDoctorResourceScope(client, actor) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)) return false;
  const result = await client.query(
    'SELECT (EXISTS (SELECT 1 FROM dr.user_patient_scope_grants WHERE user_id=$1::uuid) ' +
    'OR EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants WHERE user_id=$1::uuid)) AS allowed',
    [actor.userId],
  );
  return result.rows?.[0]?.allowed === true;
}


export async function hasAnyInsurerResourceScope(client, actor) {
  if (manager(actor)) return true;
  if (!client || typeof client.query !== 'function'
    || typeof actor?.userId !== 'string' || !UUID.test(actor.userId)) return false;
  const result = await client.query(
    'SELECT EXISTS (SELECT 1 FROM dr.user_insurer_scope_grants WHERE user_id=$1::uuid) AS allowed',
    [actor.userId],
  );
  return result.rows?.[0]?.allowed === true;
}
