import { randomUUID } from 'node:crypto';
import { getCurrentJalaliDate, jalaliToGregorianIsoDate, normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';
import { WORKDAY_SNAPSHOT_SQL, serializeWorkdayTotals } from '../workday/snapshot.mjs';

const MAX_REASON_LENGTH = 500;

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

function exactObject(value, allowed, code) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).some((key) => !allowed.includes(key))) fail(code);
}

function normalizeReason(value) {
  if (typeof value !== 'string') fail('INVALID_WORKDAY_REOPEN_REASON');
  const reason = value.normalize('NFC').trim();
  if (reason.length < 3 || reason.length > MAX_REASON_LENGTH
    || /[\u0000-\u001f\u007f]/.test(reason)) fail('INVALID_WORKDAY_REOPEN_REASON');
  return reason;
}

function localClock(now, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).format(now);
  } catch {
    fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }
}

async function currentClinicDay(client, clock) {
  const clinic = await client.query(
    'SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE',
  );
  if (clinic.rowCount !== 1 || typeof clinic.rows[0].time_zone !== 'string'
    || !clinic.rows[0].time_zone.trim()) fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);

  const now = clock();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) fail('WORKDAY_CLOCK_UNAVAILABLE', 500);
  const timeZone = clinic.rows[0].time_zone;
  let dateJalali;
  try {
    dateJalali = getCurrentJalaliDate({ timeZone, now });
  } catch {
    fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }
  return {
    dateJalali,
    dateGregorian: jalaliToGregorianIsoDate(dateJalali),
    timeZone,
    localTime: localClock(now, timeZone),
  };
}

async function appendWorkdayEvent(client, {
  workdayId, kind, previousState, newState, actor, actorLabel,
  dateJalali, localTime, reason = null, snapshotVersion = null,
}) {
  await client.query(
    'INSERT INTO dr.workday_events ' +
    '(id, work_day_id, event_kind, previous_state, new_state, actor_user_id, actor_label_snapshot, ' +
    'business_date_jalali, local_time, reason, snapshot_version) ' +
    'VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $7, $8::dr.jalali_date, $9::time, $10, $11)',
    [randomUUID(), workdayId, kind, previousState, newState, actor?.userId ?? null,
      actorLabel, dateJalali, localTime, reason, snapshotVersion],
  );
}

async function lockCurrentWorkday(client, clock, lockMode, requestedDateJalali = null, { createIfMissing = true } = {}) {
  if (!['SHARE', 'UPDATE'].includes(lockMode)) throw new TypeError('Invalid workday row lock mode.');
  const current = await currentClinicDay(client, clock);
  let businessDateJalali;
  try { businessDateJalali = requestedDateJalali == null ? current.dateJalali : normalizeJalaliDateInput(requestedDateJalali); }
  catch { fail('INVALID_WORKDAY_DATE'); }
  if (businessDateJalali > current.dateJalali) fail('WORKDAY_DATE_IN_FUTURE', 409);
  const businessDateGregorian = jalaliToGregorianIsoDate(businessDateJalali);
  const inserted = createIfMissing ? await client.query(
    'INSERT INTO dr.work_days ' +
    '(id, business_date_jalali, state, opened_local_time, opened_at_utc) ' +
    'VALUES ($1::uuid, $2::dr.jalali_date, \'open\', $3::time, clock_timestamp()) ' +
    'ON CONFLICT (business_date_jalali) DO NOTHING RETURNING id::text AS id',
    [randomUUID(), businessDateJalali, current.localTime],
  ) : { rowCount: 0, rows: [] };
  if (inserted.rowCount === 1) {
    await appendWorkdayEvent(client, {
      workdayId: inserted.rows[0].id,
      kind: 'system_opened',
      previousState: null,
      newState: 'open',
      actor: null,
      actorLabel: 'سیستم',
      dateJalali: businessDateJalali,
      localTime: current.localTime,
    });
  }

  const day = await client.query(
    'SELECT id::text AS id, business_date_jalali::text AS business_date_jalali, state, ' +
    'opened_local_time::text AS opened_local_time, closed_local_time::text AS closed_local_time, ' +
    'closed_at_utc, closed_by_user_id::text AS closed_by_user_id ' +
    'FROM dr.work_days WHERE business_date_jalali = $1::dr.jalali_date FOR ' + lockMode,
    [businessDateJalali],
  );
  if (day.rowCount !== 1) {
    if (!createIfMissing) fail('WORKDAY_NOT_CLOSED', 409);
    fail('WORKDAY_UNAVAILABLE', 500);
  }
  return { current, day: day.rows[0], businessDateJalali, businessDateGregorian };
}

/**
 * Serializes a daily mutation against close/reopen. SHARE locks allow normal
 * clinic writes to proceed concurrently, but a close's UPDATE lock waits for
 * all in-flight mutations and blocks later writes until the close commits.
 */
export async function assertCurrentWorkdayOpen(client, { clock = () => new Date(), dateJalali = null } = {}) {
  const { current, day, businessDateJalali } = await lockCurrentWorkday(client, clock, 'SHARE', dateJalali);
  if (day.state !== 'open') fail('WORKDAY_CLOSED', 409);
  return { workdayId: day.id, businessDateJalali, localTime: current.localTime };
}

export async function assertWorkdaysOpen(client, { clock = () => new Date(), datesJalali = [] } = {}) {
  if (!Array.isArray(datesJalali) || datesJalali.length > 8) fail('INVALID_WORKDAY_DATES');
  const normalized = [...new Set(datesJalali.map((value) => {
    try { return normalizeJalaliDateInput(value); } catch { fail('INVALID_WORKDAY_DATE'); }
  }))].sort();
  for (const dateJalali of normalized) await assertCurrentWorkdayOpen(client, { clock, dateJalali });
  return normalized;
}


function requireManager(actor) {
  if (actor?.isManager !== true) fail('MANAGER_REQUIRED', 403);
}

async function closeCurrentWorkday({ client, actor, payload }, clock) {
  requireManager(actor);
  exactObject(payload, ['dateJalali'], 'INVALID_WORKDAY_CLOSE_PAYLOAD');
  if (typeof payload.dateJalali !== 'string') fail('INVALID_WORKDAY_DATE');
  let requestedDate;
  try { requestedDate = normalizeJalaliDateInput(payload.dateJalali); } catch { fail('INVALID_WORKDAY_DATE'); }
  const { current, day, businessDateJalali, businessDateGregorian } = await lockCurrentWorkday(client, clock, 'UPDATE', requestedDate);
  if (day.state !== 'open') fail('WORKDAY_ALREADY_CLOSED', 409);

  const latest = await client.query(
    'SELECT COALESCE(MAX(snapshot_version), 0)::text AS latest_version ' +
    'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid',
    [day.id],
  );
  const latestVersion = BigInt(latest.rows[0]?.latest_version ?? '0');
  if (latestVersion >= 2147483647n) fail('WORKDAY_SNAPSHOT_VERSION_OVERFLOW', 409);
  const snapshotVersion = Number(latestVersion + 1n);

  const captured = await client.query(WORKDAY_SNAPSHOT_SQL, [
    businessDateJalali, businessDateGregorian, current.timeZone,
  ]);
  if (!Array.isArray(captured.rows) || captured.rows.length < 1) fail('WORKDAY_SNAPSHOT_UNAVAILABLE', 500);
  const unposted = captured.rows.find((row) => row.total_code === 'performed_treatment_without_financial_snapshot_count');
  if (!unposted || unposted.record_count == null) fail('WORKDAY_SNAPSHOT_UNAVAILABLE', 500);
  let unpostedCount;
  try { unpostedCount = BigInt(unposted.record_count); } catch { fail('WORKDAY_SNAPSHOT_UNAVAILABLE', 500); }
  if (unpostedCount > 0n) fail('WORKDAY_UNPOSTED_TREATMENTS', 409);
  const totals = serializeWorkdayTotals(captured.rows);
  await client.query(
    'INSERT INTO dr.workday_close_totals ' +
    '(work_day_id, snapshot_version, total_code, amount_rial, record_count, quantity_value) ' +
    'SELECT $1::uuid, $2::integer, x.total_code, x.amount_rial, x.record_count, x.quantity_value ' +
    'FROM jsonb_to_recordset($3::jsonb) AS x(total_code text, amount_rial bigint, record_count bigint, quantity_value numeric)',
    [day.id, snapshotVersion, JSON.stringify(captured.rows)],
  );
  await client.query(
    'UPDATE dr.work_days SET state = \'closed\', closed_local_time = $2::time, ' +
    'closed_at_utc = clock_timestamp(), closed_by_user_id = $3::uuid, ' +
    'closed_by_label_snapshot = $4, reopened_by_user_id = NULL, reopen_reason = NULL, ' +
    'updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [day.id, current.localTime, actor.userId, actor.displayName],
  );
  await appendWorkdayEvent(client, {
    workdayId: day.id, kind: 'closed', previousState: 'open', newState: 'closed',
    actor, actorLabel: actor.displayName, dateJalali: businessDateJalali,
    localTime: current.localTime, snapshotVersion,
  });
  return {
    entityId: day.id,
    businessDateJalali,
    state: 'closed',
    snapshotVersion,
    totals,
    status: 'closed',
  };
}

async function reopenCurrentWorkday({ client, actor, payload }, clock) {
  requireManager(actor);
  exactObject(payload, ['dateJalali', 'reason'], 'INVALID_WORKDAY_REOPEN_PAYLOAD');
  const reason = normalizeReason(payload.reason);
  let requestedDate;
  try { requestedDate = normalizeJalaliDateInput(payload.dateJalali); } catch { fail('INVALID_WORKDAY_DATE'); }
  const { current, businessDateJalali, day } = await lockCurrentWorkday(
    client, clock, 'UPDATE', requestedDate, { createIfMissing: false },
  );
  if (day.state !== 'closed') fail('WORKDAY_NOT_CLOSED', 409);
  const latest = await client.query(
    'SELECT COALESCE(MAX(snapshot_version), 0)::text AS latest_version ' +
    'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid',
    [day.id],
  );
  const snapshotVersion = Number(BigInt(latest.rows[0]?.latest_version ?? '0'));
  if (!Number.isSafeInteger(snapshotVersion) || snapshotVersion < 1) fail('WORKDAY_CLOSE_SNAPSHOT_MISSING', 500);

  await client.query(
    'UPDATE dr.work_days SET state = \'open\', reopened_by_user_id = $2::uuid, ' +
    'reopen_reason = $3, updated_at_utc = clock_timestamp() WHERE id = $1::uuid',
    [day.id, actor.userId, reason],
  );
  await appendWorkdayEvent(client, {
    workdayId: day.id, kind: 'reopened', previousState: 'closed', newState: 'open',
    actor, actorLabel: actor.displayName, dateJalali: businessDateJalali,
    localTime: current.localTime, reason, snapshotVersion,
  });
  return {
    entityId: day.id,
    businessDateJalali,
    state: 'open',
    snapshotVersion,
    reason,
    status: 'reopened',
  };
}

export function registerWorkdayCommands(registry, { clock = () => new Date() } = {}) {
  for (const id of ['workday.close', 'workday.reopen']) {
    if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Workday command registry collision: ' + id);
  }
  registry.set('workday.close', Object.freeze({
    permissionId: 'workday.close',
    entityType: 'workday',
    resource: 'workday',
    maxExecutionMs: 10000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: (context) => closeCurrentWorkday(context, clock),
  }));
  registry.set('workday.reopen', Object.freeze({
    permissionId: 'workday.reopen',
    entityType: 'workday',
    resource: 'workday',
    maxExecutionMs: 5000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: (context) => reopenCurrentWorkday(context, clock),
  }));
  return registry;
}


/**
 * Appointment slots in the future are not tied to an already closable day.
 * For today and historical dates, serialize every appointment mutation with
 * that date's workday state so a closed snapshot cannot be altered afterward.
 */
export async function assertWorkdaysOpenOrFuture(client, { clock = () => new Date(), datesJalali = [] } = {}) {
  if (!Array.isArray(datesJalali) || datesJalali.length > 8) fail('INVALID_WORKDAY_DATES');
  const normalized = [...new Set(datesJalali.map((value) => {
    try { return normalizeJalaliDateInput(value); } catch { fail('INVALID_WORKDAY_DATE'); }
  }))].sort();
  for (const dateJalali of normalized) {
    try {
      await assertCurrentWorkdayOpen(client, { clock, dateJalali });
    } catch (error) {
      if (error?.code !== 'WORKDAY_DATE_IN_FUTURE') throw error;
    }
  }
  return normalized;
}
