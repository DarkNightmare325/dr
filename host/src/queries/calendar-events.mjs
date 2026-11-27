import { QueryAuthorizationError } from '../security/query-authorization.mjs';

export function registerCalendarEventsQuery(registry) {
  const id = 'calendar.events.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Calendar query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id,
    resource: 'calendar',
    maxExecutionMs: 3000,
    assertScope: async () => true,
    query: async ({ client, criteria }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((key) => key !== 'year')
        || !Number.isInteger(criteria.year) || criteria.year < 1 || criteria.year > 3177) {
        throw new QueryAuthorizationError('INVALID_CALENDAR_QUERY', 400);
      }
      const result = await client.query(
        'SELECT d.calendar_year, d.revision, d.published_at_utc, ' +
        'e.event_date_jalali::text AS event_date_jalali, e.title, e.event_type ' +
        'FROM dr.calendar_dataset_versions d LEFT JOIN dr.calendar_events e ON e.dataset_version_id = d.id ' +
        'WHERE d.calendar_year = $1 AND d.is_active = TRUE ' +
        'ORDER BY e.event_date_gregorian, e.title',
        [criteria.year],
      );
      if (result.rowCount === 0) return { items: [], calendarYear: criteria.year, revision: null, nextCursor: null };
      const first = result.rows[0];
      return {
        calendarYear: first.calendar_year,
        revision: first.revision,
        publishedAt: first.published_at_utc.toISOString(),
        items: result.rows.filter((row) => row.event_date_jalali !== null).map((row) => ({
          dateJalali: row.event_date_jalali,
          title: row.title,
          type: row.event_type,
        })),
        nextCursor: null,
      };
    },
  }));
  return registry;
}
