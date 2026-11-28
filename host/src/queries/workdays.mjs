import { getCurrentJalaliDate } from '../calendar/jalali-date.mjs';
import { QueryAuthorizationError } from '../security/query-authorization.mjs';

function fail(code, status = 400) {
  throw new QueryAuthorizationError(code, status);
}

export function registerWorkdayCurrentQuery(registry, { clock = () => new Date() } = {}) {
  const id = 'workday.current.view';
  if (!(registry instanceof Map) || registry.has(id)) throw new TypeError('Workday query registry collision.');
  registry.set(id, Object.freeze({
    permissionId: id,
    resource: 'workday',
    maxExecutionMs: 5000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    query: async ({ client }) => {
      const clinic = await client.query('SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE');
      if (clinic.rowCount !== 1 || typeof clinic.rows[0].time_zone !== 'string'
        || !clinic.rows[0].time_zone.trim()) fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
      const now = clock();
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) fail('WORKDAY_CLOCK_UNAVAILABLE', 500);
      let dateJalali;
      try { dateJalali = getCurrentJalaliDate({ timeZone: clinic.rows[0].time_zone, now }); }
      catch { fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500); }
      const dayResult = await client.query(
        'SELECT id::text AS id, business_date_jalali::text AS business_date_jalali, state, ' +
        'opened_local_time::text AS opened_local_time, opened_at_utc, ' +
        'closed_local_time::text AS closed_local_time, closed_at_utc, closed_by_label_snapshot, ' +
        'reopened_by_user_id IS NOT NULL AS was_reopened, reopen_reason ' +
        'FROM dr.work_days WHERE business_date_jalali = $1::dr.jalali_date',
        [dateJalali],
      );
      if (dayResult.rowCount === 0) {
        return { businessDateJalali: dateJalali, state: 'not_started',
          latestSnapshotVersion: null, totals: [], events: [] };
      }
      if (dayResult.rowCount !== 1) fail('WORKDAY_STATE_CORRUPT', 500);
      const day = dayResult.rows[0];
      const latestResult = await client.query(
        'SELECT COALESCE(MAX(snapshot_version), 0)::integer AS latest_version ' +
        'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid', [day.id],
      );
      const latestSnapshotVersion = Number(latestResult.rows[0]?.latest_version ?? 0);
      const totalsResult = latestSnapshotVersion > 0
        ? await client.query(
          'SELECT total_code, amount_rial::text AS amount_rial, record_count::text AS record_count, ' +
          'quantity_value::text AS quantity_value, captured_at_utc FROM dr.workday_close_totals ' +
          'WHERE work_day_id = $1::uuid AND snapshot_version = $2::integer ORDER BY total_code',
          [day.id, latestSnapshotVersion],
        )
        : { rows: [] };
      const eventsResult = await client.query(
        'SELECT event_kind, previous_state, new_state, actor_label_snapshot, ' +
        'business_date_jalali::text AS business_date_jalali, local_time::text AS local_time, ' +
        'occurred_at_utc, reason, snapshot_version FROM dr.workday_events ' +
        'WHERE work_day_id = $1::uuid ORDER BY occurred_at_utc DESC, id DESC LIMIT 20',
        [day.id],
      );
      return {
        workdayId: day.id, businessDateJalali: day.business_date_jalali, state: day.state,
        openedLocalTime: day.opened_local_time, openedAtUtc: day.opened_at_utc,
        closedLocalTime: day.closed_local_time, closedAtUtc: day.closed_at_utc,
        closedByLabel: day.closed_by_label_snapshot, wasReopened: day.was_reopened === true,
        reopenReason: day.reopen_reason,
        latestSnapshotVersion: latestSnapshotVersion > 0 ? latestSnapshotVersion : null,
        totals: (totalsResult.rows || []).map((row) => ({
          totalCode: row.total_code,
          amountRial: row.amount_rial == null ? null : String(row.amount_rial),
          recordCount: row.record_count == null ? null : String(row.record_count),
          quantity: row.quantity_value == null ? null : String(row.quantity_value),
          capturedAtUtc: row.captured_at_utc,
        })),
        events: (eventsResult.rows || []).map((row) => ({
          kind: row.event_kind, previousState: row.previous_state, newState: row.new_state,
          actorLabel: row.actor_label_snapshot, businessDateJalali: row.business_date_jalali,
          localTime: row.local_time, occurredAtUtc: row.occurred_at_utc,
          reason: row.reason, snapshotVersion: row.snapshot_version,
        })),
      };
    },
  }));
  return registry;
}
