import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasPatientResourceScope, hasDoctorResourceScope } from '../security/resource-scope.mjs';
import { assertWorkdaysOpen as assertOpenWorkdays } from './workdays.mjs';

const COMMAND_ID = 'treatment.clinical.edit';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED = ['treatmentId', 'doctorStaffId', 'assistantStaffId', 'serviceCode',
  'serviceName', 'serviceDateJalali', 'localTime', 'clinicalNotes', 'changeReason'];
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }

function normalize(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((key) => !ALLOWED.includes(key))) fail('INVALID_TREATMENT_EDIT_PAYLOAD');
  if (typeof payload.treatmentId !== 'string' || !UUID.test(payload.treatmentId)) fail('INVALID_TREATMENT_ID');
  if (typeof payload.changeReason !== 'string' || payload.changeReason.trim().length < 3
    || payload.changeReason.trim().length > 500 || /[\u0000-\u001f\u007f]/.test(payload.changeReason)) fail('CHANGE_REASON_REQUIRED');
  const fields = {};
  if (Object.hasOwn(payload, 'doctorStaffId')) {
    if (typeof payload.doctorStaffId !== 'string' || !UUID.test(payload.doctorStaffId)) fail('INVALID_DOCTOR_STAFF_ID');
    fields.doctorStaffId = payload.doctorStaffId;
  }
  if (Object.hasOwn(payload, 'assistantStaffId')) {
    if (payload.assistantStaffId !== null && (typeof payload.assistantStaffId !== 'string' || !UUID.test(payload.assistantStaffId))) fail('INVALID_ASSISTANT_STAFF_ID');
    fields.assistantStaffId = payload.assistantStaffId;
  }
  if (Object.hasOwn(payload, 'serviceCode')) {
    if (typeof payload.serviceCode !== 'string' || payload.serviceCode.trim().length < 1 || payload.serviceCode.trim().length > 80) fail('INVALID_SERVICE_CODE');
    fields.serviceCode = payload.serviceCode.trim();
  }
  if (Object.hasOwn(payload, 'serviceName')) {
    if (typeof payload.serviceName !== 'string' || payload.serviceName.trim().length < 1 || payload.serviceName.trim().length > 240) fail('INVALID_SERVICE_NAME');
    fields.serviceName = payload.serviceName.trim();
  }
  if (Object.hasOwn(payload, 'serviceDateJalali')) {
    try { fields.serviceDateJalali = normalizeJalaliDateInput(payload.serviceDateJalali); } catch { fail('INVALID_JALALI_DATE'); }
    fields.serviceDateGregorian = jalaliToGregorianIsoDate(fields.serviceDateJalali);
  }
  if (Object.hasOwn(payload, 'localTime')) {
    if (payload.localTime !== null && (typeof payload.localTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(payload.localTime))) fail('INVALID_LOCAL_TIME');
    fields.localTime = payload.localTime;
  }
  if (Object.hasOwn(payload, 'clinicalNotes')) {
    if (payload.clinicalNotes !== null && (typeof payload.clinicalNotes !== 'string' || payload.clinicalNotes.length > 8000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(payload.clinicalNotes))) fail('INVALID_CLINICAL_NOTES');
    fields.clinicalNotes = payload.clinicalNotes?.trim() || null;
  }
  if (Object.keys(fields).length === 0) fail('NO_CLINICAL_FIELDS_TO_UPDATE');
  return { treatmentId: payload.treatmentId, changeReason: payload.changeReason.trim(), fields };
}

export async function editTreatmentClinical({ client, actor, payload, assertWorkdaysOpen = assertOpenWorkdays }) {
  const value = normalize(payload);
  const current = await client.query(
    'SELECT id, patient_id::text AS patient_id, doctor_staff_id, assistant_staff_id, performed_service_code, ' +
    'performed_service_name_snapshot, service_date_jalali::text AS service_date_jalali, service_date_gregorian::text AS service_date_gregorian, ' +
    'local_time::text AS local_time, clinical_notes, current_clinical_version ' +
    'FROM dr.treatment_events WHERE id = $1::uuid AND status = \'performed\' FOR UPDATE',
    [value.treatmentId],
  );
  if (current.rowCount !== 1) fail('PERFORMED_TREATMENT_NOT_FOUND', 404);
  const old = current.rows[0];
  if (!(await hasPatientResourceScope(client, actor, old.patient_id))) fail('RESOURCE_SCOPE_DENIED', 403);
  const next = {
    doctorStaffId: value.fields.doctorStaffId ?? old.doctor_staff_id,
    assistantStaffId: Object.hasOwn(value.fields, 'assistantStaffId') ? value.fields.assistantStaffId : old.assistant_staff_id,
    serviceCode: value.fields.serviceCode ?? old.performed_service_code,
    serviceName: value.fields.serviceName ?? old.performed_service_name_snapshot,
    serviceDateJalali: value.fields.serviceDateJalali ?? old.service_date_jalali,
    serviceDateGregorian: value.fields.serviceDateGregorian ?? old.service_date_gregorian ?? jalaliToGregorianIsoDate(old.service_date_jalali),
    localTime: Object.hasOwn(value.fields, 'localTime') ? value.fields.localTime : old.local_time,
    clinicalNotes: Object.hasOwn(value.fields, 'clinicalNotes') ? value.fields.clinicalNotes : old.clinical_notes,
  };
  if (!(await hasDoctorResourceScope(client, actor, next.doctorStaffId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const doctor = await client.query("SELECT id FROM dr.staff_members WHERE id = $1::uuid AND status = 'active'", [next.doctorStaffId]);
  if (doctor.rowCount !== 1) fail('ACTIVE_DOCTOR_NOT_FOUND', 404);
  if (next.assistantStaffId) {
    const assistant = await client.query("SELECT id FROM dr.staff_members WHERE id = $1::uuid AND status = 'active'", [next.assistantStaffId]);
    if (assistant.rowCount !== 1) fail('ACTIVE_ASSISTANT_NOT_FOUND', 404);
  }
  await assertWorkdaysOpen(client, { datesJalali: [old.service_date_jalali, next.serviceDateJalali] });
  const version = old.current_clinical_version + 1;
  await client.query(
    'UPDATE dr.treatment_clinical_versions SET is_current = FALSE WHERE treatment_id = $1::uuid AND is_current = TRUE',
    [value.treatmentId],
  );
  await client.query(
    'UPDATE dr.treatment_events SET doctor_staff_id = $2::uuid, assistant_staff_id = $3::uuid, ' +
    'performed_service_code = $4, performed_service_name_snapshot = $5, service_date_jalali = $6::dr.jalali_date, service_date_gregorian = $7::date, ' +
    'local_time = $8::time, clinical_notes = $9, current_clinical_version = $10 WHERE id = $1::uuid',
    [value.treatmentId, next.doctorStaffId, next.assistantStaffId, next.serviceCode,
      next.serviceName, next.serviceDateJalali, next.serviceDateGregorian, next.localTime, next.clinicalNotes, version],
  );
  await client.query(
    'INSERT INTO dr.treatment_clinical_versions (' +
    'id, treatment_id, version_number, performed_service_code, performed_service_name, ' +
    'doctor_staff_id, assistant_staff_id, service_date_jalali, service_date_gregorian, local_time, clinical_notes, ' +
    'changed_by_user_id, change_reason, is_current) ' +
    'VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7::uuid, $8::dr.jalali_date, $9::date, $10::time, $11, $12::uuid, $13, TRUE)',
    [randomUUID(), value.treatmentId, version, next.serviceCode, next.serviceName,
      next.doctorStaffId, next.assistantStaffId, next.serviceDateJalali, next.serviceDateGregorian, next.localTime,
      next.clinicalNotes, actor.userId, value.changeReason],
  );
  return { entityId: value.treatmentId, clinicalVersion: version };
}

export function registerTreatmentClinicalEditCommand(registry, { assertWorkdaysOpen = assertOpenWorkdays } = {}) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) throw new TypeError('Treatment edit registry collision.');
  registry.set(COMMAND_ID, Object.freeze({
    permissionId: COMMAND_ID, entityType: 'treatment', resource: 'treatment',
    maxExecutionMs: 7000, assertScope: async () => true,
    operation: (context) => editTreatmentClinical({ ...context, assertWorkdaysOpen }),
  }));
  return registry;
}
