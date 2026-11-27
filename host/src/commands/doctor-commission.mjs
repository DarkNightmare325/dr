import { randomUUID } from 'node:crypto';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_DOCTOR_COMMISSION_PAYLOAD');
}
function date(value, code) {
  if (typeof value !== 'string' || value.length > 24) fail(code);
  try { return normalizeJalaliDateInput(value); } catch { fail(code); }
}
function percent(value, code) {
  const input = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof input !== 'string' || !/^(?:0|[1-9][0-9]?)(?:\.\d{1,2})?$/.test(input)) fail(code);
  const [whole, fraction = ''] = input.split('.');
  const basisPoints = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (!Number.isSafeInteger(basisPoints) || basisPoints > 10000) fail(code);
  return (basisPoints / 100).toFixed(2);
}
function cadence(value, code) {
  if (!['monthly','quarterly','manual'].includes(value)) fail(code);
  return value;
}

export function registerDoctorCommissionCommands(registry) {
  const id = 'payroll.doctor.commission.manage';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Doctor commission command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id, entityType: 'doctor_commission', resource: 'doctor_commission',
    maxExecutionMs: 7000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: async ({ client, actor, payload }) => {
      object(payload);
      const allowed = [
        'doctorStaffId','effectiveFromJalali','effectiveToJalali',
        'freeRate','franchiseRate','insuranceRate','insuranceBasis',
        'freePayoutCadence','franchisePayoutCadence','insurancePayoutCadence',
      ];
      if (Object.keys(payload).some((key) => !allowed.includes(key))) fail('UNEXPECTED_DOCTOR_COMMISSION_FIELD');
      if (typeof payload.doctorStaffId !== 'string' || !UUID.test(payload.doctorStaffId)) fail('INVALID_DOCTOR_STAFF_ID');
      const start = date(payload.effectiveFromJalali, 'INVALID_COMMISSION_EFFECTIVE_FROM');
      const end = payload.effectiveToJalali == null ? null : date(payload.effectiveToJalali, 'INVALID_COMMISSION_EFFECTIVE_TO');
      if (end && end < start) fail('INVALID_COMMISSION_EFFECTIVE_RANGE');
      const freeRate = percent(payload.freeRate, 'INVALID_FREE_COMMISSION_RATE');
      const franchiseRate = percent(payload.franchiseRate, 'INVALID_FRANCHISE_COMMISSION_RATE');
      const insuranceRate = percent(payload.insuranceRate, 'INVALID_INSURANCE_COMMISSION_RATE');
      if (!['performed_value','patient_received','insurer_received'].includes(payload.insuranceBasis)) fail('INVALID_INSURANCE_COMMISSION_BASIS');
      const freeCadence = cadence(payload.freePayoutCadence, 'INVALID_FREE_PAYOUT_CADENCE');
      const franchiseCadence = cadence(payload.franchisePayoutCadence, 'INVALID_FRANCHISE_PAYOUT_CADENCE');
      const insuranceCadence = cadence(payload.insurancePayoutCadence, 'INVALID_INSURANCE_PAYOUT_CADENCE');

      // Lock the doctor row so two concurrent rate-history writes cannot overlap.
      const doctor = await client.query(
        'SELECT id FROM dr.staff_members WHERE id=$1::uuid AND status=\'active\' FOR UPDATE',
        [payload.doctorStaffId],
      );
      if (doctor.rowCount !== 1) fail('ACTIVE_DOCTOR_NOT_FOUND', 404);
      const overlap = await client.query(
        'SELECT 1 FROM dr.doctor_commission_rate_history WHERE doctor_staff_id=$1::uuid ' +
        'AND (effective_to_jalali IS NULL OR effective_to_jalali >= $2::dr.jalali_date) ' +
        'AND ($3::dr.jalali_date IS NULL OR effective_from_jalali <= $3::dr.jalali_date) LIMIT 1',
        [payload.doctorStaffId, start, end],
      );
      if (overlap.rowCount) fail('DOCTOR_COMMISSION_RATE_RANGE_OVERLAP', 409);
      const idValue = randomUUID();
      await client.query(
        'INSERT INTO dr.doctor_commission_rate_history ' +
        '(id,doctor_staff_id,effective_from_jalali,effective_to_jalali,free_rate,franchise_rate,insurance_rate,' +
        'insurance_basis,free_payout_cadence,franchise_payout_cadence,insurance_payout_cadence,' +
        'actor_user_id,actor_label_snapshot,source_version) ' +
        'VALUES ($1::uuid,$2::uuid,$3::dr.jalali_date,$4::dr.jalali_date,$5::numeric,$6::numeric,$7::numeric,' +
        '$8,$9,$10,$11,$12::uuid,$13,$14)',
        [idValue,payload.doctorStaffId,start,end,freeRate,franchiseRate,insuranceRate,
          payload.insuranceBasis,freeCadence,franchiseCadence,insuranceCadence,
          actor.userId,actor.displayName,'host-doctor-commission-v1'],
      );
      return {
        entityId:idValue, doctorStaffId:payload.doctorStaffId,
        effectiveFromJalali:start, effectiveToJalali:end,
        freeRate, franchiseRate, insuranceRate, insuranceBasis:payload.insuranceBasis,
        status:'recorded',
      };
    },
  }));
  return registry;
}
