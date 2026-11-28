import { randomUUID } from 'node:crypto';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { hasPatientResourceScope, hasDoctorResourceScope, hasAppointmentResourceScope } from '../security/resource-scope.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { assertAppointmentWithinClinicSchedule } from './appointment-schedule-policy.mjs';
import { assertWorkdaysOpenOrFuture as assertOpenWorkdayDates } from './workdays.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;
const CANCELLABLE_STATUSES = new Set(['scheduled', 'confirmed', 'arrived']);
const EDITABLE_STATUSES = new Set(['scheduled', 'confirmed', 'arrived', 'completed', 'no_show']);
const STATUS_TRANSITIONS = Object.freeze({
  scheduled: new Set(['confirmed', 'arrived', 'completed', 'no_show']),
  confirmed: new Set(['scheduled', 'arrived', 'completed', 'no_show']),
  arrived: new Set(['completed', 'no_show']),
  completed: new Set(),
  no_show: new Set(),
  cancelled: new Set(),
});

function fail(code, status = 400) { throw new CommandAuthorizationError(code, status); }
function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) fail('INVALID_APPOINTMENT_PAYLOAD');
}
function cleanText(value, code, max, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) fail(code);
    return null;
  }
  if (typeof value !== 'string') fail(code);
  const result = value.normalize('NFC').trim();
  if ((required && !result) || result.length > max || /[\u0000-\u001f\u007f]/.test(result)) fail(code);
  return result || null;
}
function uuid(value, code, nullable = false) {
  if (nullable && (value === undefined || value === null || value === '')) return null;
  if (typeof value !== 'string' || !UUID.test(value)) fail(code);
  return value;
}
function date(value) {
  if (typeof value !== 'string' || value.length > 24) fail('INVALID_APPOINTMENT_DATE');
  try { return normalizeJalaliDateInput(value); } catch { fail('INVALID_APPOINTMENT_DATE'); }
}
function time(value) {
  if (typeof value !== 'string' || !TIME.test(value)) fail('INVALID_APPOINTMENT_TIME');
  return value.length === 5 ? value + ':00' : value;
}
function duration(value) {
  if (!Number.isSafeInteger(value) || value < 5 || value > 1440) fail('INVALID_APPOINTMENT_DURATION');
  return value;
}
function amount(value) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof normalized !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(normalized)
    || BigInt(normalized) > 9223372036854775807n) fail('INVALID_ESTIMATED_AMOUNT_RIAL');
  return normalized;
}

const CREATE_FIELDS = new Set([
  'patientId', 'prospectName', 'prospectPhone', 'doctorStaffId', 'appointmentDateJalali',
  'startTimeLocal', 'durationMinutes', 'reason', 'estimatedAmountRial', 'followUpText',
]);
export function normalizeAppointmentCreatePayload(payload) {
  object(payload);
  if (Object.keys(payload).some((key) => !CREATE_FIELDS.has(key))) fail('UNEXPECTED_APPOINTMENT_FIELD');
  const patientId = uuid(payload.patientId, 'INVALID_PATIENT_ID', true);
  const prospectName = cleanText(payload.prospectName, 'INVALID_PROSPECT_NAME', 160, { required: !patientId });
  if (patientId && (payload.prospectName !== undefined || payload.prospectPhone !== undefined)) {
    fail('PATIENT_AND_PROSPECT_CANNOT_BE_SET_TOGETHER');
  }
  return Object.freeze({
    patientId,
    prospectName,
    prospectPhone: cleanText(payload.prospectPhone, 'INVALID_PROSPECT_PHONE', 40),
    doctorStaffId: uuid(payload.doctorStaffId, 'INVALID_DOCTOR_STAFF_ID'),
    appointmentDateJalali: date(payload.appointmentDateJalali),
    appointmentDateGregorian: jalaliToGregorianIsoDate(date(payload.appointmentDateJalali)),
    startTimeLocal: time(payload.startTimeLocal),
    durationMinutes: duration(payload.durationMinutes),
    reason: cleanText(payload.reason, 'INVALID_APPOINTMENT_REASON', 2000),
    estimatedAmountRial: amount(payload.estimatedAmountRial),
    followUpText: cleanText(payload.followUpText, 'INVALID_FOLLOW_UP_TEXT', 2000),
  });
}

const EDIT_FIELDS = Object.freeze({
  doctorStaffId: 'doctor_staff_id',
  appointmentDateJalali: 'appointment_date_jalali',
  startTimeLocal: 'start_time_local',
  durationMinutes: 'duration_minutes',
  reason: 'reason',
  estimatedAmountRial: 'estimated_amount_rial',
  followUpText: 'follow_up_text',
  prospectName: 'prospect_name_snapshot',
  prospectPhone: 'prospect_phone_snapshot',
  status: 'status',
});
export function normalizeAppointmentEditPayload(payload) {
  object(payload);
  if (Object.keys(payload).some((key) => key !== 'appointmentId' && !Object.hasOwn(EDIT_FIELDS, key))) {
    fail('UNEXPECTED_APPOINTMENT_FIELD');
  }
  const appointmentId = uuid(payload.appointmentId, 'INVALID_APPOINTMENT_ID');
  const changes = {};
  for (const key of Object.keys(EDIT_FIELDS)) {
    if (!Object.hasOwn(payload, key)) continue;
    switch (key) {
      case 'doctorStaffId': changes.doctor_staff_id = uuid(payload[key], 'INVALID_DOCTOR_STAFF_ID'); break;
      case 'appointmentDateJalali': {
        const jalali = date(payload[key]);
        changes.appointment_date_jalali = jalali;
        changes.appointment_date_gregorian = jalaliToGregorianIsoDate(jalali);
        break;
      }
      case 'startTimeLocal': changes.start_time_local = time(payload[key]); break;
      case 'durationMinutes': changes.duration_minutes = duration(payload[key]); break;
      case 'reason': changes.reason = cleanText(payload[key], 'INVALID_APPOINTMENT_REASON', 2000); break;
      case 'estimatedAmountRial': changes.estimated_amount_rial = amount(payload[key]); break;
      case 'followUpText': changes.follow_up_text = cleanText(payload[key], 'INVALID_FOLLOW_UP_TEXT', 2000); break;
      case 'prospectName': changes.prospect_name_snapshot = cleanText(payload[key], 'INVALID_PROSPECT_NAME', 160, { required: true }); break;
      case 'prospectPhone': changes.prospect_phone_snapshot = cleanText(payload[key], 'INVALID_PROSPECT_PHONE', 40); break;
      case 'status':
        if (!EDITABLE_STATUSES.has(payload[key])) fail('INVALID_APPOINTMENT_STATUS');
        changes.status = payload[key];
        break;
      default: break;
    }
  }
  if (Object.keys(changes).length === 0) fail('EMPTY_APPOINTMENT_UPDATE');
  return { appointmentId, changes };
}

async function lockAppointmentScheduleResources(client, { doctorStaffId, patientId = null }) {
  // A booking occupies both a doctor slot and (when linked) a patient slot.
  // Sort namespaced lock keys so every command acquires shared resources in
  // the same order and concurrent cross-doctor bookings cannot deadlock.
  const lockKeys = [
    'dr.appointment.doctor:' + doctorStaffId,
    ...(patientId ? ['dr.appointment.patient:' + patientId] : []),
  ].sort();
  for (const lockKey of lockKeys) {
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
      [lockKey],
    );
  }
  const doctor = await client.query(
    "SELECT id FROM dr.staff_members WHERE id = $1::uuid AND status = 'active'",
    [doctorStaffId],
  );
  if (doctor.rowCount !== 1) fail('ACTIVE_DOCTOR_NOT_FOUND', 404);
}

async function assertNoScheduleConflict(client, {
  doctorStaffId, patientId = null, dateGregorian, startTime, durationMinutes, excludeAppointmentId = null,
}) {
  const conflict = await client.query(
    "SELECT id FROM dr.appointments WHERE doctor_staff_id = $1::uuid " +
    "AND archived_at_utc IS NULL AND status NOT IN ('cancelled','no_show','completed') " +
    "AND appointment_date_gregorian BETWEEN $2::date - 1 AND $2::date + 1 " +
    "AND (appointment_date_gregorian + start_time_local) < " +
    "($2::date + $3::time + ($4::integer * INTERVAL '1 minute')) " +
    "AND (appointment_date_gregorian + start_time_local + (duration_minutes * INTERVAL '1 minute')) > " +
    "($2::date + $3::time) AND ($5::uuid IS NULL OR id <> $5::uuid) LIMIT 1",
    [doctorStaffId, dateGregorian, startTime, durationMinutes, excludeAppointmentId],
  );
  if (conflict.rowCount) fail('APPOINTMENT_TIME_CONFLICT', 409);

  if (patientId) {
    const patientConflict = await client.query(
      "SELECT id FROM dr.appointments WHERE patient_id = $1::uuid " +
      "AND archived_at_utc IS NULL AND status NOT IN ('cancelled','no_show','completed') " +
      "AND appointment_date_gregorian BETWEEN $2::date - 1 AND $2::date + 1 " +
      "AND (appointment_date_gregorian + start_time_local) < " +
      "($2::date + $3::time + ($4::integer * INTERVAL '1 minute')) " +
      "AND (appointment_date_gregorian + start_time_local + (duration_minutes * INTERVAL '1 minute')) > " +
      "($2::date + $3::time) AND ($5::uuid IS NULL OR id <> $5::uuid) LIMIT 1",
      [patientId, dateGregorian, startTime, durationMinutes, excludeAppointmentId],
    );
    if (patientConflict.rowCount) fail('PATIENT_APPOINTMENT_TIME_CONFLICT', 409);
  }
}

async function appendEvent(client, {
  appointmentId, kind, previous = null, next = null, actor, reason = null, linkedPatientId = null, snapshot = {},
}) {
  await client.query(
    'INSERT INTO dr.appointment_events ' +
    '(id, appointment_id, event_kind, previous_date_jalali, previous_start_time, new_date_jalali, new_start_time, ' +
    'previous_status, new_status, linked_patient_id, actor_user_id, actor_label_snapshot, reason, change_snapshot) ' +
    'VALUES ($1::uuid, $2::uuid, $3, $4::dr.jalali_date, $5::time, $6::dr.jalali_date, $7::time, ' +
    '$8, $9, $10::uuid, $11::uuid, $12, $13, $14::jsonb)',
    [randomUUID(), appointmentId, kind,
      previous?.date ?? null, previous?.time ?? null, next?.date ?? null, next?.time ?? null,
      previous?.status ?? null, next?.status ?? null, linkedPatientId,
      actor.userId, actor.displayName, reason, JSON.stringify(snapshot)],
  );
}

async function createAppointment({ client, actor, payload, assertWorkdaysOpenOrFuture = assertOpenWorkdayDates }) {
  const value = normalizeAppointmentCreatePayload(payload);
  if (!(await hasDoctorResourceScope(client, actor, value.doctorStaffId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (value.patientId && !(await hasPatientResourceScope(client, actor, value.patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (value.patientId) {
    const patient = await client.query('SELECT id FROM dr.patients WHERE id = $1::uuid AND is_active = TRUE FOR SHARE', [value.patientId]);
    if (patient.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
  }
  await assertWorkdaysOpenOrFuture(client, { datesJalali: [value.appointmentDateJalali] });
  await lockAppointmentScheduleResources(client, { doctorStaffId: value.doctorStaffId, patientId: value.patientId });
  await assertAppointmentWithinClinicSchedule(client, {
    dateGregorian: value.appointmentDateGregorian,
    startTime: value.startTimeLocal,
    durationMinutes: value.durationMinutes,
  });
  await assertNoScheduleConflict(client, {
    doctorStaffId: value.doctorStaffId,
    dateGregorian: value.appointmentDateGregorian,
    startTime: value.startTimeLocal,
    durationMinutes: value.durationMinutes,
    patientId: value.patientId,
  });
  const id = randomUUID();
  const inserted = await client.query(
    "INSERT INTO dr.appointments (id, patient_id, prospect_name_snapshot, prospect_phone_snapshot, doctor_staff_id, " +
    "appointment_date_jalali, appointment_date_gregorian, start_time_local, duration_minutes, status, follow_up_text, " +
    "follow_up_by_user_id, reason, estimated_amount_rial, created_by_user_id, creator_label_snapshot) " +
    "VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid, $6::dr.jalali_date, $7::date, $8::time, $9, 'scheduled', $10, " +
    "$11::uuid, $12, $13::bigint, $14::uuid, $15) RETURNING id::text AS id",
    [id, value.patientId, value.prospectName, value.prospectPhone, value.doctorStaffId,
      value.appointmentDateJalali, value.appointmentDateGregorian, value.startTimeLocal, value.durationMinutes,
      value.followUpText, value.followUpText ? actor.userId : null, value.reason, value.estimatedAmountRial,
      actor.userId, actor.displayName],
  );
  await appendEvent(client, {
    appointmentId: inserted.rows[0].id, kind: 'created', actor,
    next: { date: value.appointmentDateJalali, time: value.startTimeLocal, status: 'scheduled' },
  });
  return { entityId: inserted.rows[0].id, status: 'scheduled', appointmentDateJalali: value.appointmentDateJalali };
}

async function editAppointment({ client, actor, payload, assertWorkdaysOpenOrFuture = assertOpenWorkdayDates }) {
  const { appointmentId, changes } = normalizeAppointmentEditPayload(payload);
  const currentResult = await client.query(
    'SELECT id::text AS id, patient_id::text AS patient_id, doctor_staff_id::text AS doctor_staff_id, ' +
    'appointment_date_jalali::text AS date_jalali, appointment_date_gregorian::text AS date_gregorian, ' +
    'start_time_local::text AS start_time, duration_minutes, status, archived_at_utc, prospect_name_snapshot, ' +
    'prospect_phone_snapshot, follow_up_text, reason, estimated_amount_rial::text AS estimated_amount_rial ' +
    'FROM dr.appointments WHERE id = $1::uuid FOR UPDATE',
    [appointmentId],
  );
  if (currentResult.rowCount !== 1) fail('APPOINTMENT_NOT_FOUND', 404);
  const current = currentResult.rows[0];
  if (!(await hasAppointmentResourceScope(client, actor, appointmentId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (current.archived_at_utc || current.status === 'cancelled') fail('APPOINTMENT_NOT_EDITABLE', 409);
  if (current.patient_id && (Object.hasOwn(changes, 'prospect_name_snapshot') || Object.hasOwn(changes, 'prospect_phone_snapshot'))) {
    fail('LINKED_PROSPECT_SNAPSHOT_IMMUTABLE', 409);
  }
  const nextDoctor = changes.doctor_staff_id ?? current.doctor_staff_id;
  const nextDate = changes.appointment_date_jalali ?? current.date_jalali;
  const nextGregorian = changes.appointment_date_gregorian ?? current.date_gregorian;
  const nextTime = changes.start_time_local ?? current.start_time;
  const nextDuration = changes.duration_minutes ?? current.duration_minutes;
  const nextStatus = changes.status ?? current.status;
  if (nextStatus !== current.status && !STATUS_TRANSITIONS[current.status]?.has(nextStatus)) {
    fail('INVALID_APPOINTMENT_STATUS_TRANSITION', 409);
  }
  if (nextDoctor !== current.doctor_staff_id && !(await hasDoctorResourceScope(client, actor, nextDoctor))) fail('RESOURCE_SCOPE_DENIED', 403);
  await assertWorkdaysOpenOrFuture(client, { datesJalali: [current.date_jalali, nextDate] });
  const scheduleChanged = nextDoctor !== current.doctor_staff_id || nextDate !== current.date_jalali
    || nextTime !== current.start_time || nextDuration !== current.duration_minutes;
  if (scheduleChanged) {
    await lockAppointmentScheduleResources(client, {
      doctorStaffId: nextDoctor,
      patientId: current.patient_id,
    });
    if (!['cancelled', 'no_show', 'completed'].includes(nextStatus)) {
      await assertAppointmentWithinClinicSchedule(client, {
        dateGregorian: nextGregorian,
        startTime: nextTime,
        durationMinutes: nextDuration,
      });
      await assertNoScheduleConflict(client, {
        doctorStaffId: nextDoctor, dateGregorian: nextGregorian, startTime: nextTime,
        durationMinutes: nextDuration, patientId: current.patient_id,
        excludeAppointmentId: appointmentId,
      });
    }
  }
  if (Object.hasOwn(changes, 'follow_up_text')) changes.follow_up_by_user_id = actor.userId;
  const entries = Object.entries(changes);
  const params = entries.map(([, value]) => value);
  const assignments = entries.map(([column], index) => '"' + column + '" = $' + (index + 1)
    + (column === 'appointment_date_jalali' ? '::dr.jalali_date' :
      column === 'appointment_date_gregorian' ? '::date' :
      column === 'doctor_staff_id' ? '::uuid' :
      column === 'start_time_local' ? '::time' :
      column === 'estimated_amount_rial' ? '::bigint' :
      column === 'follow_up_by_user_id' ? '::uuid' : ''));
  params.push(appointmentId);
  const updated = await client.query(
    'UPDATE dr.appointments SET ' + assignments.join(', ') + ' WHERE id = $' + params.length +
    '::uuid RETURNING id::text AS id',
    params,
  );
  if (updated.rowCount !== 1) fail('APPOINTMENT_NOT_FOUND', 404);
  const kind = scheduleChanged ? 'rescheduled'
    : nextStatus !== current.status ? 'status_changed' : 'details_updated';
  const snapshotFields = {
    doctor_staff_id: 'doctor_staff_id',
    appointment_date_jalali: 'date_jalali',
    start_time_local: 'start_time',
    duration_minutes: 'duration_minutes',
    status: 'status',
    reason: 'reason',
    estimated_amount_rial: 'estimated_amount_rial',
    follow_up_text: 'follow_up_text',
    prospect_name_snapshot: 'prospect_name_snapshot',
    prospect_phone_snapshot: 'prospect_phone_snapshot',
  };
  const before = {};
  const after = {};
  for (const [column, field] of Object.entries(snapshotFields)) {
    if (!Object.hasOwn(changes, column)) continue;
    before[field] = current[field];
    after[field] = changes[column];
  }
  await appendEvent(client, {
    appointmentId, kind, actor,
    previous: { date: current.date_jalali, time: current.start_time, status: current.status },
    next: { date: nextDate, time: nextTime, status: nextStatus },
    snapshot: { changedFields: Object.keys(changes), before, after },
  });
  return { entityId: appointmentId, status: nextStatus, appointmentDateJalali: nextDate };
}

async function cancelAppointment({ client, actor, payload, assertWorkdaysOpenOrFuture = assertOpenWorkdayDates }) {
  object(payload);
  if (Object.keys(payload).some((key) => !['appointmentId', 'reason'].includes(key))) fail('UNEXPECTED_APPOINTMENT_FIELD');
  const id = uuid(payload.appointmentId, 'INVALID_APPOINTMENT_ID');
  const reason = cleanText(payload.reason, 'INVALID_CANCELLATION_REASON', 500, { required: true });
  if (reason.length < 3) fail('INVALID_CANCELLATION_REASON');
  const current = await client.query(
    'SELECT appointment_date_jalali::text AS date_jalali, start_time_local::text AS start_time, status, archived_at_utc, patient_id::text AS patient_id, doctor_staff_id::text AS doctor_staff_id ' +
    'FROM dr.appointments WHERE id = $1::uuid FOR UPDATE',
    [id],
  );
  if (current.rowCount !== 1) fail('APPOINTMENT_NOT_FOUND', 404);
  if (!(await hasAppointmentResourceScope(client, actor, id))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (current.rows[0].archived_at_utc || !CANCELLABLE_STATUSES.has(current.rows[0].status)) fail('APPOINTMENT_NOT_CANCELLABLE', 409);
  await assertWorkdaysOpenOrFuture(client, { datesJalali: [current.rows[0].date_jalali] });
  await client.query("UPDATE dr.appointments SET status = 'cancelled', cancellation_reason = $2 WHERE id = $1::uuid", [id, reason]);
  await appendEvent(client, {
    appointmentId: id, kind: 'cancelled', actor, reason,
    previous: { date: current.rows[0].date_jalali, time: current.rows[0].start_time, status: current.rows[0].status },
    next: { date: current.rows[0].date_jalali, time: current.rows[0].start_time, status: 'cancelled' },
  });
  return { entityId: id, status: 'cancelled' };
}

async function archiveAppointment({ client, actor, payload, assertWorkdaysOpenOrFuture = assertOpenWorkdayDates }) {
  object(payload);
  if (Object.keys(payload).some((key) => !['appointmentId', 'reason'].includes(key))) fail('UNEXPECTED_APPOINTMENT_FIELD');
  const id = uuid(payload.appointmentId, 'INVALID_APPOINTMENT_ID');
  const reason = cleanText(payload.reason, 'INVALID_ARCHIVE_REASON', 500, { required: true });
  if (reason.length < 3) fail('INVALID_ARCHIVE_REASON');
  const current = await client.query(
    'SELECT appointment_date_jalali::text AS date_jalali, start_time_local::text AS start_time, status, archived_at_utc ' +
    'FROM dr.appointments WHERE id = $1::uuid FOR UPDATE',
    [id],
  );
  if (current.rowCount !== 1) fail('APPOINTMENT_NOT_FOUND', 404);
  if (!(await hasAppointmentResourceScope(client, actor, id))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (current.rows[0].archived_at_utc) fail('APPOINTMENT_ALREADY_ARCHIVED', 409);
  await assertWorkdaysOpenOrFuture(client, { datesJalali: [current.rows[0].date_jalali] });
  await client.query('UPDATE dr.appointments SET archived_at_utc = clock_timestamp(), archived_by_user_id = $2::uuid WHERE id = $1::uuid', [id, actor.userId]);
  await appendEvent(client, {
    appointmentId: id, kind: 'archived', actor, reason,
    previous: { date: current.rows[0].date_jalali, time: current.rows[0].start_time, status: current.rows[0].status },
    next: { date: current.rows[0].date_jalali, time: current.rows[0].start_time, status: current.rows[0].status },
  });
  return { entityId: id, status: 'archived' };
}

async function linkAppointmentPatient({ client, actor, payload, assertWorkdaysOpenOrFuture = assertOpenWorkdayDates }) {
  object(payload);
  if (Object.keys(payload).some((key) => !['appointmentId', 'patientId'].includes(key))) fail('UNEXPECTED_APPOINTMENT_FIELD');
  const id = uuid(payload.appointmentId, 'INVALID_APPOINTMENT_ID');
  const patientId = uuid(payload.patientId, 'INVALID_PATIENT_ID');
  const appointment = await client.query(
    'SELECT patient_id::text AS patient_id, doctor_staff_id::text AS doctor_staff_id, ' +
    'appointment_date_jalali::text AS date_jalali, appointment_date_gregorian::text AS date_gregorian, ' +
    'start_time_local::text AS start_time, duration_minutes, status, archived_at_utc ' +
    'FROM dr.appointments WHERE id = $1::uuid FOR UPDATE',
    [id],
  );
  if (appointment.rowCount !== 1) fail('APPOINTMENT_NOT_FOUND', 404);
  if (!(await hasAppointmentResourceScope(client, actor, id))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (!(await hasPatientResourceScope(client, actor, patientId))) fail('RESOURCE_SCOPE_DENIED', 403);
  if (appointment.rows[0].archived_at_utc) fail('APPOINTMENT_ARCHIVED', 409);
  if (appointment.rows[0].patient_id) fail('APPOINTMENT_ALREADY_LINKED', 409);
  await assertWorkdaysOpenOrFuture(client, { datesJalali: [appointment.rows[0].date_jalali] });
  const patient = await client.query('SELECT id FROM dr.patients WHERE id = $1::uuid AND is_active = TRUE FOR SHARE', [patientId]);
  if (patient.rowCount !== 1) fail('ACTIVE_PATIENT_NOT_FOUND', 404);
  await lockAppointmentScheduleResources(client, {
    doctorStaffId: appointment.rows[0].doctor_staff_id,
    patientId,
  });
  if (!['cancelled', 'no_show', 'completed'].includes(appointment.rows[0].status)) {
    await assertNoScheduleConflict(client, {
      doctorStaffId: appointment.rows[0].doctor_staff_id,
      dateGregorian: appointment.rows[0].date_gregorian,
      startTime: appointment.rows[0].start_time,
      durationMinutes: appointment.rows[0].duration_minutes,
      patientId,
      excludeAppointmentId: id,
    });
  }
  await client.query('UPDATE dr.appointments SET patient_id = $2::uuid WHERE id = $1::uuid', [id, patientId]);
  await appendEvent(client, { appointmentId: id, kind: 'patient_linked', actor, linkedPatientId: patientId });
  return { entityId: id, patientId, status: 'linked' };
}

export function registerAppointmentCommands(registry, { assertWorkdaysOpenOrFuture = assertOpenWorkdayDates } = {}) {
  const commands = [
    ['appointment.create', createAppointment, 5000],
    ['appointment.edit', editAppointment, 5000],
    ['appointment.cancel', cancelAppointment, 4000],
    ['appointment.archive', archiveAppointment, 4000],
    ['appointment.patient_link', linkAppointmentPatient, 4000],
  ];
  for (const [id, operation, maxExecutionMs] of commands) {
    if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Appointment command registry collision.');
    registry.set(id, Object.freeze({
      permissionId: id, entityType: 'appointment', resource: 'appointment_schedule',
      maxExecutionMs, assertScope: async () => true,
      operation: (context) => operation({ ...context, assertWorkdaysOpenOrFuture }),
    }));
  }
  return registry;
}
