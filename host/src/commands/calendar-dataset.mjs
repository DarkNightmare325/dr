import { randomUUID } from 'node:crypto';
import { getCurrentJalaliDate, jalaliToGregorianIsoDate } from '../calendar/jalali-date.mjs';
import { downloadCalendarPackage } from '../calendar/calendar-package.mjs';
import { CommandAuthorizationError } from '../security/command-authorization.mjs';

function fail(code, status = 400) {
  throw new CommandAuthorizationError(code, status);
}

async function refreshCalendarDataset({ client, actor, payload }) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
    || Object.getPrototypeOf(payload) !== Object.prototype
    || Object.keys(payload).some((key) => key !== 'year')) fail('INVALID_CALENDAR_REFRESH_PAYLOAD');

  const clinic = await client.query('SELECT time_zone FROM dr.clinic_instance LIMIT 1');
  if (clinic.rowCount !== 1 || typeof clinic.rows[0].time_zone !== 'string') {
    fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
  }
  const currentDate = getCurrentJalaliDate({ timeZone: clinic.rows[0].time_zone });
  const year = payload.year === undefined ? Number(currentDate.slice(0, 4)) : payload.year;
  if (!Number.isInteger(year) || year < 1 || year > 3177) fail('INVALID_CALENDAR_YEAR');

  const feedTemplate = process.env.DR_CALENDAR_FEED_URL;
  const publicKeyPem = process.env.DR_CALENDAR_PUBLIC_KEY_PEM;
  if (typeof feedTemplate !== 'string' || (feedTemplate.match(/\{year\}/g) || []).length !== 1
    || typeof publicKeyPem !== 'string' || !publicKeyPem.includes('BEGIN PUBLIC KEY')) {
    fail('CALENDAR_UPDATES_NOT_CONFIGURED', 503);
  }
  const feedUrl = feedTemplate.replaceAll('{year}', String(year));
  const calendar = await downloadCalendarPackage(feedUrl, { publicKeyPem });
  await client.query("SELECT pg_advisory_xact_lock(hashtext('dr.calendar.dataset.refresh'), $1)", [year]);
  if (calendar.year !== year) fail('CALENDAR_FEED_YEAR_MISMATCH');

  const active = await client.query(
    'SELECT revision, published_at_utc FROM dr.calendar_dataset_versions WHERE calendar_year = $1 AND is_active = TRUE FOR UPDATE',
    [year],
  );
  if (active.rowCount === 1 && active.rows[0].revision !== calendar.revision
    && Date.parse(calendar.publishedAt) <= new Date(active.rows[0].published_at_utc).getTime()) {
    fail('CALENDAR_PACKAGE_ROLLBACK', 409);
  }

  const existing = await client.query(
    'SELECT id::text AS id, is_active, published_at_utc FROM dr.calendar_dataset_versions WHERE calendar_year = $1 AND revision = $2 FOR UPDATE',
    [year, calendar.revision],
  );
  await client.query(
    'UPDATE dr.calendar_dataset_versions SET is_active = FALSE WHERE calendar_year = $1 AND is_active = TRUE',
    [year],
  );

  let datasetId;
  const alreadyInstalled = existing.rowCount === 1;
  if (alreadyInstalled) {
    datasetId = existing.rows[0].id;
    if (new Date(existing.rows[0].published_at_utc).getTime() !== Date.parse(calendar.publishedAt)) {
      fail('CALENDAR_REVISION_IMMUTABLE_CONFLICT', 409);
    }
    const stored = await client.query(
      'SELECT event_date_jalali::text AS date, title, event_type AS type FROM dr.calendar_events ' +
      'WHERE dataset_version_id = $1::uuid ORDER BY event_date_gregorian, title',
      [datasetId],
    );
    const expectedEvents = new Set(calendar.events.map((event) =>
      event.date + '\u0000' + event.title + '\u0000' + event.type));
    const sameEvents = stored.rowCount === calendar.events.length && stored.rows.every((row) =>
      expectedEvents.has(row.date + '\u0000' + row.title + '\u0000' + row.type));
    if (!sameEvents) fail('CALENDAR_REVISION_IMMUTABLE_CONFLICT', 409);
    await client.query('UPDATE dr.calendar_dataset_versions SET is_active = TRUE WHERE id = $1::uuid', [datasetId]);
  } else {
    datasetId = randomUUID();
    await client.query(
      'INSERT INTO dr.calendar_dataset_versions ' +
      '(id, calendar_year, revision, published_at_utc, installed_by_user_id, source_url, event_count, is_active) ' +
      'VALUES ($1::uuid, $2, $3, $4::timestamptz, $5::uuid, $6, $7, TRUE)',
      [datasetId, year, calendar.revision, calendar.publishedAt,
        actor.userId, new URL(feedUrl).origin + new URL(feedUrl).pathname, calendar.events.length],
    );
    if (calendar.events.length) {
      const rows = calendar.events.map((event) => ({
        event_date_jalali: event.date,
        event_date_gregorian: jalaliToGregorianIsoDate(event.date),
        title: event.title,
        event_type: event.type,
      }));
      await client.query(
        'INSERT INTO dr.calendar_events ' +
        '(dataset_version_id, event_date_jalali, event_date_gregorian, title, event_type) ' +
        'SELECT $1::uuid, x.event_date_jalali::dr.jalali_date, x.event_date_gregorian::date, x.title, x.event_type ' +
        'FROM jsonb_to_recordset($2::jsonb) AS x(event_date_jalali text, event_date_gregorian text, title text, event_type text)',
        [datasetId, JSON.stringify(rows)],
      );
    }
  }

  return {
    entityId: datasetId,
    year,
    revision: calendar.revision,
    eventCount: calendar.events.length,
    alreadyInstalled,
    status: 'active',
  };
}

export function registerCalendarCommands(registry) {
  const id = 'calendar.dataset.refresh';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Calendar command registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id,
    entityType: 'calendar_dataset',
    resource: 'calendar',
    maxExecutionMs: 9000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    operation: refreshCalendarDataset,
  }));
  return registry;
}
