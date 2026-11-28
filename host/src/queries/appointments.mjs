import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;

function invalid(code) { throw new QueryAuthorizationError(code, 400); }
function normalizeDate(value, code) {
  if (typeof value !== 'string' || value.length > 24) invalid(code);
  try { return normalizeJalaliDateInput(value); } catch { invalid(code); }
}
function decodeCursor(value) {
  if (value === null) return null;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    const cursor = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value
      || !cursor || typeof cursor !== 'object' || Array.isArray(cursor)
      || Object.keys(cursor).sort().join(',') !== 'date,id,time'
      || typeof cursor.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(cursor.date)
      || typeof cursor.time !== 'string' || !TIME.test(cursor.time)
      || typeof cursor.id !== 'string' || !UUID.test(cursor.id)) throw new Error('Invalid cursor');
    return cursor;
  } catch {
    invalid('INVALID_APPOINTMENT_CURSOR');
  }
}
async function readAppointmentSchedulePolicy(client) {
  const weeklyResult = await client.query(
    'SELECT d.weekday, d.is_open, h.opens_at::text AS opens_at, h.closes_at::text AS closes_at ' +
    'FROM dr.appointment_schedule_policy p ' +
    'JOIN dr.appointment_weekly_schedule d ON TRUE ' +
    'LEFT JOIN dr.appointment_weekly_hours h ON h.weekday = d.weekday ' +
    'WHERE p.singleton = TRUE ORDER BY d.weekday, h.opens_at',
  );
  const days = new Map();
  for (const row of weeklyResult.rows) {
    if (!days.has(row.weekday)) days.set(row.weekday, {
      weekday: row.weekday,
      isOpen: row.is_open === true,
      intervals: [],
    });
    if (row.opens_at && row.closes_at) {
      days.get(row.weekday).intervals.push({ opensAt: row.opens_at, closesAt: row.closes_at });
    }
  }

  const exceptionResult = await client.query(
    'SELECT e.id::text AS exception_id, e.exception_date_jalali::text AS date_jalali, ' +
    'e.mode, e.reason, h.opens_at::text AS opens_at, h.closes_at::text AS closes_at ' +
    'FROM (SELECT id, exception_date_jalali, exception_date_gregorian, mode, reason ' +
    'FROM dr.appointment_schedule_exceptions ORDER BY exception_date_gregorian DESC LIMIT 20) e ' +
    'LEFT JOIN dr.appointment_schedule_exception_hours h ON h.exception_id = e.id ' +
    'ORDER BY e.exception_date_gregorian DESC, h.opens_at',
  );
  const exceptions = new Map();
  for (const row of exceptionResult.rows) {
    if (!exceptions.has(row.exception_id)) {
      exceptions.set(row.exception_id, {
        exceptionId: row.exception_id,
        dateJalali: row.date_jalali,
        mode: row.mode,
        reason: row.reason,
        intervals: [],
      });
    }
    if (row.opens_at && row.closes_at) {
      exceptions.get(row.exception_id).intervals.push({
        opensAt: row.opens_at,
        closesAt: row.closes_at,
      });
    }
  }

  return {
    configured: days.size === 7,
    days: [...days.values()].sort((a, b) => a.weekday - b.weekday),
    exceptions: [...exceptions.values()],
  };
}

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({
    date: row.appointment_date_gregorian,
    time: row.cursor_time,
    id: row.appointment_id,
  }), 'utf8').toString('base64url');
}

export function registerAppointmentScheduleQuery(registry) {
  const id = 'appointment.schedule.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Appointment query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id,
    resource: 'appointment_schedule',
    maxExecutionMs: 4000,
    assertScope: async () => true,
    query: async ({ client, actor, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((key) => ![
          'fromDateJalali', 'toDateJalali', 'doctorStaffId', 'patientId', 'status', 'includeArchived',
        ].includes(key))) invalid('INVALID_APPOINTMENT_QUERY');
      const fromJalali = normalizeDate(criteria.fromDateJalali ?? criteria.toDateJalali, 'INVALID_APPOINTMENT_DATE_RANGE');
      const toJalali = normalizeDate(criteria.toDateJalali ?? criteria.fromDateJalali, 'INVALID_APPOINTMENT_DATE_RANGE');
      const fromGregorian = jalaliToGregorianIsoDate(fromJalali);
      const toGregorian = jalaliToGregorianIsoDate(toJalali);
      if (toGregorian < fromGregorian) invalid('INVALID_APPOINTMENT_DATE_RANGE');
      const span = (Date.parse(toGregorian + 'T00:00:00Z') - Date.parse(fromGregorian + 'T00:00:00Z')) / 86_400_000;
      if (span > 62) invalid('APPOINTMENT_DATE_RANGE_TOO_LARGE');
      const doctorStaffId = criteria.doctorStaffId ?? null;
      const patientId = criteria.patientId ?? null;
      if (doctorStaffId !== null && (typeof doctorStaffId !== 'string' || !UUID.test(doctorStaffId))) invalid('INVALID_DOCTOR_STAFF_ID');
      if (patientId !== null && (typeof patientId !== 'string' || !UUID.test(patientId))) invalid('INVALID_PATIENT_ID');
      const status = criteria.status ?? null;
      if (status !== null && !['scheduled','confirmed','arrived','completed','cancelled','no_show'].includes(status)) invalid('INVALID_APPOINTMENT_STATUS');
      const includeArchived = criteria.includeArchived ?? false;
      if (typeof includeArchived !== 'boolean') invalid('INVALID_APPOINTMENT_QUERY');
      const cursor = decodeCursor(page.cursor);
      const result = await client.query(
        'SELECT a.id::text AS appointment_id, a.patient_id::text AS patient_id, ' +
        'a.prospect_name_snapshot, a.prospect_phone_snapshot, a.doctor_staff_id::text AS doctor_staff_id, ' +
        'd.full_name AS doctor_name, a.appointment_date_jalali::text AS appointment_date_jalali, ' +
        'a.appointment_date_gregorian::text AS appointment_date_gregorian, ' +
        "to_char(a.start_time_local, 'HH24:MI:SS') AS cursor_time, a.start_time_local::text AS start_time_local, " +
        'a.duration_minutes, a.status, a.follow_up_text, a.reason, a.estimated_amount_rial::text AS estimated_amount_rial, ' +
        'a.cancellation_reason, a.archived_at_utc, a.creator_label_snapshot, ' +
        "CASE WHEN p.id IS NULL THEN NULL ELSE p.first_name || ' ' || p.last_name END AS patient_name, " +
        'p.file_number::text AS patient_file_number ' +
        'FROM dr.appointments a JOIN dr.staff_members d ON d.id = a.doctor_staff_id ' +
        'LEFT JOIN dr.patients p ON p.id = a.patient_id ' +
        'WHERE a.appointment_date_gregorian BETWEEN $1::date AND $2::date ' +
        'AND ($3::uuid IS NULL OR a.doctor_staff_id = $3::uuid) ' +
        'AND ($4::uuid IS NULL OR a.patient_id = $4::uuid) ' +
        'AND ($5::text IS NULL OR a.status = $5) ' +
        'AND ($6::boolean OR a.archived_at_utc IS NULL) ' +
        'AND ($7::date IS NULL OR (a.appointment_date_gregorian, a.start_time_local, a.id) > ($7::date, $8::time, $9::uuid)) ' +
        'AND ($10::boolean OR EXISTS (SELECT 1 FROM dr.user_doctor_scope_grants ds ' +
        'WHERE ds.user_id = $11::uuid AND ds.doctor_staff_id = a.doctor_staff_id) ' +
        'OR (a.patient_id IS NOT NULL AND (EXISTS (SELECT 1 FROM dr.user_patient_scope_grants ps ' +
        'WHERE ps.user_id = $11::uuid AND ps.patient_id = a.patient_id) OR EXISTS (' +
        'SELECT 1 FROM dr.patients scoped_patient JOIN dr.user_doctor_scope_grants pds ' +
        'ON pds.doctor_staff_id = scoped_patient.primary_doctor_id ' +
        'WHERE scoped_patient.id = a.patient_id AND pds.user_id = $11::uuid)))) ' +
        'ORDER BY a.appointment_date_gregorian, a.start_time_local, a.id LIMIT $12',
        [fromGregorian, toGregorian, doctorStaffId, patientId, status, includeArchived,
          cursor?.date ?? null, cursor?.time ?? null, cursor?.id ?? null,
          actor?.isManager === true, actor.userId, page.limit + 1],
      );
      const hasMore = result.rows.length > page.limit;
      const visible = result.rows.slice(0, page.limit);
      const schedulePolicy = actor?.isManager === true ? await readAppointmentSchedulePolicy(client) : null;
      return {
        items: visible.map((row) => ({
          appointmentId: row.appointment_id,
          patientId: row.patient_id,
          patientName: row.patient_name,
          patientFileNumber: row.patient_file_number,
          prospectName: row.prospect_name_snapshot,
          prospectPhone: row.prospect_phone_snapshot,
          doctorStaffId: row.doctor_staff_id,
          doctorName: row.doctor_name,
          appointmentDateJalali: row.appointment_date_jalali,
          startTimeLocal: row.start_time_local,
          durationMinutes: row.duration_minutes,
          status: row.status,
          followUpText: row.follow_up_text,
          reason: row.reason,
          estimatedAmountRial: row.estimated_amount_rial,
          cancellationReason: row.cancellation_reason,
          isArchived: row.archived_at_utc !== null,
          registeredBy: row.creator_label_snapshot,
        })),
        nextCursor: hasMore ? encodeCursor(visible[visible.length - 1]) : null,
        ...(schedulePolicy ? { meta: { schedulePolicy } } : {}),
      };
    },
  }));
  return registry;
}
