import { randomUUID } from 'node:crypto';
import { normalizeJalaliDateInput, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';

const POLICY_LOCK = 'dr.appointment.schedule.policy';
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

function requireObject(value, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype) fail(code);
}

function exactKeys(value, expected, code) {
  if (Object.keys(value).sort().join(',') !== [...expected].sort().join(',')) fail(code);
}

function normalizeText(value, code, maxLength, minimum = 0) {
  if (typeof value !== 'string') fail(code);
  const normalized = value.normalize('NFC').trim();
  if (normalized.length < minimum || normalized.length > maxLength
    || /[\u0000-\u001f\u007f]/.test(normalized)) fail(code);
  return normalized;
}

function clockMinutes(value, code) {
  if (typeof value !== 'string' || !TIME_PATTERN.test(value)) fail(code);
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function normalizeIntervals(value, { required = false } = {}) {
  if (!Array.isArray(value) || value.length > 4 || (required && value.length === 0)) {
    fail('INVALID_APPOINTMENT_WORKING_INTERVALS');
  }
  const intervals = value.map((item) => {
    requireObject(item, 'INVALID_APPOINTMENT_WORKING_INTERVAL');
    exactKeys(item, ['opensAt', 'closesAt'], 'INVALID_APPOINTMENT_WORKING_INTERVAL');
    const start = clockMinutes(item.opensAt, 'INVALID_APPOINTMENT_WORKING_INTERVAL');
    const end = clockMinutes(item.closesAt, 'INVALID_APPOINTMENT_WORKING_INTERVAL');
    if (start >= end) fail('INVALID_APPOINTMENT_WORKING_INTERVAL');
    return {
      opensAt: item.opensAt + ':00',
      closesAt: item.closesAt + ':00',
      start,
      end,
    };
  }).sort((a, b) => a.start - b.start);
  for (let index = 1; index < intervals.length; index += 1) {
    if (intervals[index].start < intervals[index - 1].end) {
      fail('OVERLAPPING_APPOINTMENT_WORKING_INTERVALS');
    }
  }
  return intervals.map(({ opensAt, closesAt }) => ({ opensAt, closesAt }));
}

function normalizeDate(value) {
  if (typeof value !== 'string' || value.length > 24) fail('INVALID_APPOINTMENT_EXCEPTION_DATE');
  try {
    const jalali = normalizeJalaliDateInput(value);
    return { jalali, gregorian: jalaliToGregorianIsoDate(jalali) };
  } catch {
    fail('INVALID_APPOINTMENT_EXCEPTION_DATE');
  }
}

export function normalizeAppointmentSchedulePolicyPayload(payload) {
  requireObject(payload, 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
  if (payload.kind === 'weekly') {
    exactKeys(payload, ['kind', 'days'], 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
    if (!Array.isArray(payload.days) || payload.days.length !== 7) fail('INVALID_APPOINTMENT_WEEKLY_SCHEDULE');
    const seen = new Set();
    const days = payload.days.map((item) => {
      requireObject(item, 'INVALID_APPOINTMENT_WEEKLY_DAY');
      exactKeys(item, ['weekday', 'isOpen', 'intervals'], 'INVALID_APPOINTMENT_WEEKLY_DAY');
      if (!Number.isInteger(item.weekday) || item.weekday < 0 || item.weekday > 6
        || seen.has(item.weekday) || typeof item.isOpen !== 'boolean') {
        fail('INVALID_APPOINTMENT_WEEKLY_DAY');
      }
      seen.add(item.weekday);
      const intervals = normalizeIntervals(item.intervals, { required: item.isOpen });
      if (!item.isOpen && intervals.length) fail('CLOSED_APPOINTMENT_DAY_HAS_HOURS');
      return { weekday: item.weekday, isOpen: item.isOpen, intervals };
    }).sort((a, b) => a.weekday - b.weekday);
    if (seen.size !== 7) fail('INVALID_APPOINTMENT_WEEKLY_SCHEDULE');
    return Object.freeze({ kind: 'weekly', days });
  }

  if (payload.kind === 'exception.set') {
    exactKeys(payload, ['kind', 'dateJalali', 'mode', 'reason', 'intervals'], 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
    const date = normalizeDate(payload.dateJalali);
    if (!['closed', 'open'].includes(payload.mode)) fail('INVALID_APPOINTMENT_EXCEPTION_MODE');
    const reason = normalizeText(payload.reason, 'INVALID_APPOINTMENT_EXCEPTION_REASON', 500, 3);
    const intervals = normalizeIntervals(payload.intervals, { required: payload.mode === 'open' });
    if (payload.mode === 'closed' && intervals.length) fail('CLOSED_APPOINTMENT_EXCEPTION_HAS_HOURS');
    return Object.freeze({ kind: 'exception.set', ...date, mode: payload.mode, reason, intervals });
  }

  if (payload.kind === 'exception.remove') {
    exactKeys(payload, ['kind', 'dateJalali', 'reason'], 'INVALID_APPOINTMENT_POLICY_PAYLOAD');
    const date = normalizeDate(payload.dateJalali);
    const reason = normalizeText(payload.reason, 'INVALID_APPOINTMENT_EXCEPTION_REASON', 500, 3);
    return Object.freeze({ kind: 'exception.remove', ...date, reason });
  }

  fail('INVALID_APPOINTMENT_POLICY_OPERATION');
}

function clockToMinutes(value) {
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(value));
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

export async function assertAppointmentWithinClinicSchedule(client, {
  dateGregorian, startTime, durationMinutes,
}) {
  await client.query(
    'SELECT pg_advisory_xact_lock_shared(hashtextextended($1::text, 0))',
    [POLICY_LOCK],
  );

  const day = await client.query(
    'SELECT d.is_open FROM dr.appointment_schedule_policy p ' +
    'JOIN dr.appointment_weekly_schedule d ON TRUE ' +
    'WHERE p.singleton = TRUE ' +
    'AND d.weekday = EXTRACT(DOW FROM $1::date)::smallint ' +
    'AND (SELECT count(*) FROM dr.appointment_weekly_schedule) = 7',
    [dateGregorian],
  );
  if (day.rowCount !== 1) fail('APPOINTMENT_SCHEDULE_NOT_CONFIGURED', 503);

  const exception = await client.query(
    'SELECT id::text AS id, mode FROM dr.appointment_schedule_exceptions ' +
    'WHERE exception_date_gregorian = $1::date',
    [dateGregorian],
  );

  let windows;
  if (exception.rowCount === 1 && exception.rows[0].mode === 'closed') {
    fail('APPOINTMENT_EXCEPTION_CLOSED', 409);
  }
  if (exception.rowCount === 1) {
    const result = await client.query(
      'SELECT opens_at::text AS opens_at, closes_at::text AS closes_at ' +
      'FROM dr.appointment_schedule_exception_hours WHERE exception_id = $1::uuid ORDER BY opens_at',
      [exception.rows[0].id],
    );
    windows = result.rows;
  } else {
    if (day.rows[0].is_open !== true) fail('APPOINTMENT_DAY_CLOSED', 409);
    const result = await client.query(
      'SELECT opens_at::text AS opens_at, closes_at::text AS closes_at ' +
      'FROM dr.appointment_weekly_hours ' +
      'WHERE weekday = EXTRACT(DOW FROM $1::date)::smallint ORDER BY opens_at',
      [dateGregorian],
    );
    windows = result.rows;
  }

  const start = clockToMinutes(startTime);
  const end = start + durationMinutes;
  const fits = windows.some((window) => {
    const open = clockToMinutes(window.opens_at);
    const close = clockToMinutes(window.closes_at);
    return open >= 0 && close > open && start >= open && end <= close;
  });
  if (!fits) fail('APPOINTMENT_OUTSIDE_WORKING_HOURS', 409);
  return { policyMode: exception.rowCount === 1 ? 'exception' : 'weekly' };
}

async function updateAppointmentSchedulePolicy({ client, actor, payload }) {
  const value = normalizeAppointmentSchedulePolicyPayload(payload);
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))',
    [POLICY_LOCK],
  );

  if (value.kind === 'weekly') {
    await client.query(
      'INSERT INTO dr.appointment_schedule_policy (singleton, updated_by_user_id, updated_at_utc) ' +
      'VALUES (TRUE, $1::uuid, clock_timestamp()) ' +
      'ON CONFLICT (singleton) DO UPDATE SET updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at_utc = EXCLUDED.updated_at_utc',
      [actor.userId],
    );
    await client.query('DELETE FROM dr.appointment_weekly_schedule');
    for (const day of value.days) {
      await client.query(
        'INSERT INTO dr.appointment_weekly_schedule (weekday, is_open, updated_by_user_id, updated_at_utc) ' +
        'VALUES ($1, $2, $3::uuid, clock_timestamp())',
        [day.weekday, day.isOpen, actor.userId],
      );
      for (const interval of day.intervals) {
        await client.query(
          'INSERT INTO dr.appointment_weekly_hours (weekday, opens_at, closes_at) VALUES ($1, $2::time, $3::time)',
          [day.weekday, interval.opensAt, interval.closesAt],
        );
      }
    }
    return {
      result: { status: 'updated', kind: 'weekly' },
      auditDetails: { kind: 'weekly', configuredWeekdays: 7, days: value.days },
    };
  }

  if (value.kind === 'exception.set') {
    const id = await client.query(
      'INSERT INTO dr.appointment_schedule_exceptions ' +
      '(id, exception_date_jalali, exception_date_gregorian, mode, reason, created_by_user_id, updated_by_user_id) ' +
      'VALUES ($1::uuid, $2::dr.jalali_date, $3::date, $4, $5, $6::uuid, $6::uuid) ' +
      'ON CONFLICT (exception_date_gregorian) DO UPDATE SET ' +
      'exception_date_jalali = EXCLUDED.exception_date_jalali, mode = EXCLUDED.mode, reason = EXCLUDED.reason, ' +
      'updated_by_user_id = EXCLUDED.updated_by_user_id, updated_at_utc = clock_timestamp() ' +
      'RETURNING id::text AS id',
      [randomUUID(), value.jalali, value.gregorian, value.mode, value.reason, actor.userId],
    );
    const exceptionId = id.rows[0].id;
    await client.query(
      'DELETE FROM dr.appointment_schedule_exception_hours WHERE exception_id = $1::uuid',
      [exceptionId],
    );
    for (const interval of value.intervals) {
      await client.query(
        'INSERT INTO dr.appointment_schedule_exception_hours (exception_id, opens_at, closes_at) ' +
        'VALUES ($1::uuid, $2::time, $3::time)',
        [exceptionId, interval.opensAt, interval.closesAt],
      );
    }
    return {
      result: { entityId: exceptionId, status: 'saved', kind: 'exception', dateJalali: value.jalali, mode: value.mode },
      auditDetails: { kind: value.kind, dateJalali: value.jalali, mode: value.mode, intervals: value.intervals, reason: value.reason },
    };
  }

  const removed = await client.query(
    'DELETE FROM dr.appointment_schedule_exceptions WHERE exception_date_gregorian = $1::date RETURNING id::text AS id',
    [value.gregorian],
  );
  if (removed.rowCount !== 1) fail('APPOINTMENT_EXCEPTION_NOT_FOUND', 404);
  return {
    result: { entityId: removed.rows[0].id, status: 'removed', dateJalali: value.jalali },
    auditDetails: { kind: value.kind, dateJalali: value.jalali, reason: value.reason },
  };
}

export function registerAppointmentSchedulePolicyCommand(registry) {
  const id = 'appointment.schedule_policy.update';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Appointment schedule policy command collision.');
  registry.set(id, Object.freeze({
    permissionId: id,
    entityType: 'appointment_schedule_policy',
    resource: 'appointment_schedule_policy',
    maxExecutionMs: 7000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: updateAppointmentSchedulePolicy,
  }));
  return registry;
}
