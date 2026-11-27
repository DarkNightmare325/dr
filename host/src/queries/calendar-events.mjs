import { QueryAuthorizationError } from '../security/query-authorization.mjs';

function encodeCursor(row) {
  return Buffer.from(JSON.stringify({
    date: row.event_date_gregorian,
    title: row.title,
  }), 'utf8').toString('base64url');
}

function decodeCursor(value) {
  if (value === null) return null;
  try {
    const json = Buffer.from(value, 'base64url').toString('utf8');
    const decoded = JSON.parse(json);
    if (Buffer.from(json, 'utf8').toString('base64url') !== value
      || !decoded || typeof decoded !== 'object' || Array.isArray(decoded)
      || Object.keys(decoded).sort().join(',') !== 'date,title'
      || typeof decoded.date !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(decoded.date)
      || typeof decoded.title !== 'string' || decoded.title.length > 180) throw new Error('Invalid cursor');
    return decoded;
  } catch {
    throw new QueryAuthorizationError('INVALID_CALENDAR_CURSOR', 400);
  }
}

export function registerCalendarEventsQuery(registry) {
  const id = 'calendar.events.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Calendar query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id,
    resource: 'calendar',
    maxExecutionMs: 3000,
    assertScope: async () => true,
    query: async ({ client, criteria, page }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((key) => key !== 'year')
        || !Number.isInteger(criteria.year) || criteria.year < 1 || criteria.year > 3177) {
        throw new QueryAuthorizationError('INVALID_CALENDAR_QUERY', 400);
      }
      const cursor = decodeCursor(page.cursor);
      const result = await client.query(
        'SELECT e.event_date_gregorian::text AS event_date_gregorian, ' +
        'e.event_date_jalali::text AS event_date_jalali, e.title, e.event_type ' +
        'FROM dr.calendar_dataset_versions d JOIN dr.calendar_events e ON e.dataset_version_id = d.id ' +
        'WHERE d.calendar_year = $1 AND d.is_active = TRUE ' +
        'AND ($2::date IS NULL OR (e.event_date_gregorian, e.title) > ($2::date, $3::text)) ' +
        'ORDER BY e.event_date_gregorian, e.title LIMIT $4',
        [criteria.year, cursor?.date ?? null, cursor?.title ?? null, page.limit + 1],
      );
      const hasMore = result.rows.length > page.limit;
      const visible = result.rows.slice(0, page.limit);
      return {
        items: visible.map((row) => ({
          dateJalali: row.event_date_jalali,
          title: row.title,
          type: row.event_type,
        })),
        nextCursor: hasMore ? encodeCursor(visible[visible.length - 1]) : null,
      };
    },
  }));
  return registry;
}
