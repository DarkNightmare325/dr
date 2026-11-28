import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasPatientResourceScope, hasDoctorResourceScope, hasInsurerResourceScope } from '../security/resource-scope.mjs';
import { assertCurrentWorkdayOpen } from './workdays.mjs';

const COMMAND_ID = 'treatment.create';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const STATES = new Set(['M', 'D', 'B', 'L', 'O', 'I']);

function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function validateSurface(tooth, surface) {
  const q = Math.floor(tooth / 10), p = tooth % 10;
  const validTooth = ((q >= 1 && q <= 4 && p >= 1 && p <= 8)
    || (q >= 5 && q <= 8 && p >= 1 && p <= 5));
  return validTooth && STATES.has(surface)
    && (surface !== 'O' || p >= 4) && (surface !== 'I' || p <= 3);
}
function normalize(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype) fail('INVALID_TREATMENT_PAYLOAD');
  const allowed = ['patientId', 'doctorStaffId', 'assistantStaffId', 'serviceCode',
    'serviceName', 'serviceDateJalali', 'localTime', 'mode', 'clinicalNotes', 'surfaces',
    'insurerId', 'tariffLineId', 'referralId', 'insurerNameSnapshot', 'referralNumberSnapshot',
    'policyNumberSnapshot', 'referralExpirySnapshot'];
  if (Object.keys(payload).some((key) => !allowed.includes(key))) fail('UNEXPECTED_TREATMENT_FIELD');
  for (const key of ['patientId', 'doctorStaffId']) {
    if (typeof payload[key] !== 'string' || !UUID.test(payload[key])) fail('INVALID_' + key.replace(/[A-Z]/g, (x) => '_' + x).toUpperCase());
  }
  for (const key of ['assistantStaffId', 'insurerId', 'tariffLineId', 'referralId']) {
    if (payload[key] !== undefined && payload[key] !== null && (typeof payload[key] !== 'string' || !UUID.test(payload[key]))) fail('INVALID_' + key.replace(/[A-Z]/g, (x) => '_' + x).toUpperCase());
  }
  if (typeof payload.serviceCode !== 'string' || payload.serviceCode.trim().length < 1 || payload.serviceCode.trim().length > 80) fail('INVALID_SERVICE_CODE');
  if (typeof payload.serviceName !== 'string' || payload.serviceName.trim().length < 1 || payload.serviceName.trim().length > 240) fail('INVALID_SERVICE_NAME');
  let serviceDateJalali;
  try { serviceDateJalali = normalizeJalaliDateInput(payload.serviceDateJalali); } catch { fail('INVALID_JALALI_DATE'); }
  const serviceDateGregorian = jalaliToGregorianIsoDate(serviceDateJalali);
  if (payload.localTime !== undefined && payload.localTime !== null
    && (typeof payload.localTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(payload.localTime))) fail('INVALID_LOCAL_TIME');
  if (!['A', 'B', 'C', 'D'].includes(payload.mode)) fail('INVALID_TREATMENT_MODE');
  if (payload.clinicalNotes !== undefined && payload.clinicalNotes !== null
    && (typeof payload.clinicalNotes !== 'string' || payload.clinicalNotes.length > 8000
      || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(payload.clinicalNotes))) fail('INVALID_CLINICAL_NOTES');
  const surfaces = payload.surfaces === undefined ? [] : payload.surfaces;
  if (!Array.isArray(surfaces) || surfaces.length > 32) fail('INVALID_TREATMENT_SURFACES');
  const seen = new Set();
  const cleanSurfaces = surfaces.map((surface) => {
    if (!surface || typeof surface !== 'object' || Array.isArray(surface)
      || Object.getPrototypeOf(surface) !== Object.prototype
      || Object.keys(surface).some((key) => !['toothNumber', 'surfaceCode'].includes(key))
      || !Number.isInteger(surface.toothNumber) || typeof surface.surfaceCode !== 'string'
      || !validateSurface(surface.toothNumber, surface.surfaceCode)) fail('INVALID_TREATMENT_SURFACE');
    const key = surface.toothNumber + ':' + surface.surfaceCode;
    if (seen.has(key)) fail('DUPLICATE_TREATMENT_SURFACE');
    seen.add(key);
    return { toothNumber: surface.toothNumber, surfaceCode: surface.surfaceCode };
  });
  return {
    patientId: payload.patientId, doctorStaffId: payload.doctorStaffId,
    assistantStaffId: payload.assistantStaffId ?? null,
    serviceCode: payload.serviceCode.trim(), serviceName: payload.serviceName.trim(),
    serviceDateJalali, serviceDateGregorian, localTime: payload.localTime ?? null,
    mode: payload.mode, clinicalNotes: payload.clinicalNotes?.trim() || null, surfaces: cleanSurfaces,
    insurerId: payload.insurerId ?? null, tariffLineId: payload.tariffLineId ?? null, referralId: payload.referralId ?? null,
    insurerNameSnapshot: payload.insurerNameSnapshot, referralNumberSnapshot: payload.referralNumberSnapshot,
    policyNumberSnapshot: payload.policyNumberSnapshot, referralExpirySnapshot: payload.referralExpirySnapshot,
  };
}

async function persistTreatment({ client, actor, payload, insuranceOnly = false, assertWorkdayOpen = assertCurrentWorkdayOpen }) {
  const value = normalize(payload);
  if (insuranceOnly) {
    if (value.mode !== 'D') fail('INSURANCE_ONLY_MODE_REQUIRED');
    if (!value.insurerId || !value.tariffLineId || !value.referralId) fail('MODE_D_INSURER_TARIFF_AND_REFERRAL_REQUIRED');
    if (value.referralExpirySnapshot !== undefined && value.referralExpirySnapshot !== null
      && (typeof value.referralExpirySnapshot !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.referralExpirySnapshot))) fail('INVALID_REFERRAL_EXPIRY');
  } else if (value.mode === 'D') fail('MODE_D_REQUIRES_DEDICATED_COMMAND');
  await assertWorkdayOpen(client, { dateJalali: value.serviceDateJalali });
  if (!(await hasPatientResourceScope(client, actor, value.patientId))
    || !(await hasDoctorResourceScope(client, actor, value.doctorStaffId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (value.insurerId && !(await hasInsurerResourceScope(client, actor, value.insurerId))) fail('RESOURCE_SCOPE_DENIED', 403);
  const patient = await client.query('SELECT id FROM dr.patients WHERE id = $1::uuid AND is_active = TRUE FOR SHARE', [value.patientId]);
  if (patient.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
  const doctor = await client.query("SELECT id FROM dr.staff_members WHERE id = $1::uuid AND status = 'active' FOR SHARE", [value.doctorStaffId]);
  if (doctor.rowCount !== 1) fail('ACTIVE_DOCTOR_NOT_FOUND', 404);
  if (value.assistantStaffId) {
    const assistant = await client.query("SELECT id FROM dr.staff_members WHERE id = $1::uuid AND status = 'active' FOR SHARE", [value.assistantStaffId]);
    if (assistant.rowCount !== 1) fail('ACTIVE_ASSISTANT_NOT_FOUND', 404);
  }
  let tariff = null;
  if (value.tariffLineId) {
    // Read the immutable tariff-to-contract link first, then lock the contract
    // before locking insurer/version/line rows. This preserves the documented
    // contract -> insurer -> tariff-version lock order used by activation.
    const tariffIdentity = await client.query(
      'SELECT v.contract_id::text AS contract_id FROM dr.tariff_versions v ' +
      'JOIN dr.tariff_lines l ON l.tariff_version_id = v.id ' +
      'WHERE v.insurer_id = $1::uuid AND l.id = $2::uuid',
      [value.insurerId, value.tariffLineId],
    );
    if (tariffIdentity.rowCount !== 1) fail('ACTIVE_INSURER_TARIFF_LINE_NOT_FOUND', 404);
    const contractId = tariffIdentity.rows[0].contract_id;
    if (contractId !== null) {
      const contract = await client.query(
        "SELECT id FROM dr.insurance_contracts WHERE id = $1::uuid AND insurer_id = $2::uuid " +
        "AND status = 'active' AND effective_from_jalali <= $3::dr.jalali_date " +
        "AND expiry_date_jalali >= $3::dr.jalali_date FOR SHARE",
        [contractId, value.insurerId, value.serviceDateJalali],
      );
      if (contract.rowCount !== 1) fail('INSURANCE_CONTRACT_OUTSIDE_VALIDITY', 409);
    }
    const selected = await client.query(
      "SELECT i.id::text AS insurer_id, i.name AS insurer_name, v.id::text AS tariff_version_id, v.version_label, l.id::text AS tariff_line_id, l.tariff_type, l.service_code, l.service_name, l.free_price_rial::text AS free_price_rial, l.contract_price_rial::text AS contract_price_rial, l.insurer_share_rial::text AS insurer_share_rial, l.insurer_share_percent::text AS insurer_share_percent, l.patient_share_rial::text AS patient_share_rial, l.patient_share_percent::text AS patient_share_percent FROM dr.insurers i JOIN dr.tariff_versions v ON v.insurer_id = i.id AND v.status = 'active' JOIN dr.tariff_lines l ON l.tariff_version_id = v.id WHERE i.id = $1::uuid AND l.id = $2::uuid AND i.status = 'active' AND (v.effective_from_jalali IS NULL OR v.effective_from_jalali <= $3::dr.jalali_date) AND (v.effective_to_jalali IS NULL OR v.effective_to_jalali >= $3::dr.jalali_date) FOR SHARE OF i, v, l",
      [value.insurerId, value.tariffLineId, value.serviceDateJalali],
    );
    if (selected.rowCount !== 1) fail('ACTIVE_INSURER_TARIFF_LINE_NOT_FOUND', 404);
    tariff = selected.rows[0];
  } else if (insuranceOnly) fail('MODE_D_TARIFF_REQUIRED');
  let referral = null;
  if (insuranceOnly) {
    const selectedReferral = await client.query(
      "SELECT r.id::text AS referral_id, r.referral_number, r.policy_number, r.expiry_date_jalali::text AS expiry_date_jalali, r.expiry_date_gregorian::text AS expiry_date_gregorian, r.patient_id::text AS patient_id, r.insurer_id::text AS insurer_id, i.name AS insurer_name FROM dr.patient_insurance_referrals r JOIN dr.insurers i ON i.id = r.insurer_id WHERE r.id = $1::uuid AND r.patient_id = $2::uuid AND r.insurer_id = $3::uuid AND r.status = 'active' AND r.expiry_date_gregorian >= $4::date FOR SHARE OF r, i",
      [value.referralId, value.patientId, value.insurerId, value.serviceDateGregorian],
    );
    if (selectedReferral.rowCount !== 1) fail('ACTIVE_PATIENT_REFERRAL_NOT_FOUND', 404);
    referral = selectedReferral.rows[0];
    if (referral.insurer_name !== tariff.insurer_name) fail('REFERRAL_INSURER_MISMATCH');
  }
  const performedServiceCode = insuranceOnly ? tariff.service_code : value.serviceCode;
  const performedServiceName = insuranceOnly ? tariff.service_name : value.serviceName;
  const treatmentId = randomUUID();
  const created = await client.query(
    'INSERT INTO dr.treatment_events (' +
    'id, patient_id, doctor_staff_id, assistant_staff_id, performed_service_code, performed_service_name_snapshot, ' +
    'service_date_jalali, service_date_gregorian, local_time, treatment_mode, clinical_notes, hidden_from_reception, created_by_user_id, creator_label_snapshot, status, ' +
    'insurer_id, referral_id, insurer_name_snapshot, referral_number_snapshot, policy_number_snapshot, referral_expiry_snapshot, referral_expiry_snapshot_gregorian, ' +
    'tariff_version_id, tariff_line_id, tariff_version_label_snapshot, tariff_type_snapshot, tariff_service_code_snapshot, tariff_service_name_snapshot, ' +
    'tariff_free_price_rial_snapshot, tariff_contract_price_rial_snapshot, tariff_insurer_share_rial_snapshot, tariff_insurer_share_percent_snapshot, tariff_patient_share_rial_snapshot, tariff_patient_share_percent_snapshot' +
    ') VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6, $7::dr.jalali_date, $8::date, $9::time, $10, $11, $12, $13::uuid, $14, \'performed\', $15::uuid, $16::uuid, $17, $18, $19, $20::dr.jalali_date, $21::date, $22::uuid, $23::uuid, $24, $25, $26, $27, $28::bigint, $29::bigint, $30::bigint, $31::numeric(5,2), $32::bigint, $33::numeric(5,2)) RETURNING id::text AS id',
    [treatmentId, value.patientId, value.doctorStaffId, value.assistantStaffId, performedServiceCode, performedServiceName,
      value.serviceDateJalali, value.serviceDateGregorian, value.localTime, value.mode, value.clinicalNotes, insuranceOnly, actor.userId, actor.displayName,
      tariff?.insurer_id ?? null, referral?.referral_id ?? null, tariff?.insurer_name ?? null,
      referral?.referral_number ?? null, referral?.policy_number ?? null,
      referral?.expiry_date_jalali ?? null, referral?.expiry_date_gregorian ?? null,
      tariff?.tariff_version_id ?? null, tariff?.tariff_line_id ?? null, tariff?.version_label ?? null, tariff?.tariff_type ?? null,
      tariff?.service_code ?? null, tariff?.service_name ?? null, tariff?.free_price_rial ?? null, tariff?.contract_price_rial ?? null,
      tariff?.insurer_share_rial ?? null, tariff?.insurer_share_percent ?? null, tariff?.patient_share_rial ?? null, tariff?.patient_share_percent ?? null],
  );
  if (value.surfaces.length) {
    await client.query('INSERT INTO dr.treatment_surfaces (treatment_id, tooth_number, surface_code) SELECT $1::uuid, x.tooth_number, x.surface_code FROM jsonb_to_recordset($2::jsonb) AS x(tooth_number smallint, surface_code text)',
      [treatmentId, JSON.stringify(value.surfaces.map((x) => ({ tooth_number: x.toothNumber, surface_code: x.surfaceCode })))]);
  }
  await client.query('INSERT INTO dr.treatment_clinical_versions (id, treatment_id, version_number, performed_service_code, performed_service_name, doctor_staff_id, assistant_staff_id, service_date_jalali, service_date_gregorian, local_time, clinical_notes, changed_by_user_id, change_reason, is_current) VALUES ($1::uuid, $2::uuid, 1, $3, $4, $5::uuid, $6::uuid, $7::dr.jalali_date, $8::date, $9::time, $10, $11::uuid, $12, TRUE)',
    [randomUUID(), treatmentId, performedServiceCode, performedServiceName, value.doctorStaffId, value.assistantStaffId, value.serviceDateJalali, value.serviceDateGregorian, value.localTime, value.clinicalNotes, actor.userId, 'ثبت اولیه درمان']);
  return { entityId: created.rows[0].id, patientId: value.patientId, status: 'performed', mode: value.mode, tariffVersionId: tariff?.tariff_version_id ?? null };
}
export async function createTreatment(context) { return persistTreatment(context); }
export async function createInsuranceOnlyTreatment(context) { return persistTreatment({ ...context, insuranceOnly: true }); }
export function registerTreatmentCreateCommand(registry, { assertWorkdayOpen = assertCurrentWorkdayOpen } = {}) {
  if (!(registry instanceof Map) || registry.has(COMMAND_ID)) throw new TypeError('Treatment command registry collision.');
  registry.set(COMMAND_ID, Object.freeze({ permissionId: COMMAND_ID, entityType: 'treatment', resource: 'treatment', maxExecutionMs: 7000, assertScope: async () => true, operation: (context) => createTreatment({ ...context, assertWorkdayOpen }) }));
  return registry;
}
export function registerInsuranceOnlyTreatmentCommand(registry, { assertWorkdayOpen = assertCurrentWorkdayOpen } = {}) {
  const commandId = 'treatment.insurance_only.create';
  if (!(registry instanceof Map) || registry.has(commandId)) throw new TypeError('Insurance-only treatment registry collision.');
  registry.set(commandId, Object.freeze({ permissionId: commandId, entityType: 'treatment', resource: 'treatment', maxExecutionMs: 7000, assertScope: async () => true, operation: (context) => createInsuranceOnlyTreatment({ ...context, assertWorkdayOpen }) }));
  return registry;
}
