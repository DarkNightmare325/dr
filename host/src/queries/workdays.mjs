import { getCurrentJalaliDate, jalaliToGregorianIsoDate, normalizeJalaliDateInput } from '../calendar/jalali-date.mjs';
import { QueryAuthorizationError } from '../security/query-authorization.mjs';
import { WORKDAY_SNAPSHOT_SQL, serializeWorkdayTotals } from '../workday/snapshot.mjs';

function fail(code, status = 400) {
  throw new QueryAuthorizationError(code, status);
}

export function registerWorkdayDateQuery(registry, { clock = () => new Date() } = {}) {
  const id = 'workday.date.view';
  if (!(registry instanceof Map) || registry.has(id)) {
    throw new TypeError('Workday query registry collision.');
  }

  registry.set(id, Object.freeze({
    permissionId: id,
    resource: 'workday',
    maxExecutionMs: 10000,
    assertScope: async ({ actor }) => actor?.isManager === true,
    query: async ({ client, criteria = {} }) => {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)
        || Object.getPrototypeOf(criteria) !== Object.prototype
        || Object.keys(criteria).some((key) => key !== 'dateJalali')) {
        fail('INVALID_WORKDAY_QUERY');
      }

      const clinic = await client.query(
        'SELECT time_zone FROM dr.clinic_instance WHERE singleton = TRUE',
      );
      if (clinic.rowCount !== 1 || typeof clinic.rows[0].time_zone !== 'string'
        || !clinic.rows[0].time_zone.trim()) fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);

      const now = clock();
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) fail('WORKDAY_CLOCK_UNAVAILABLE', 500);

      let currentDateJalali;
      try {
        currentDateJalali = getCurrentJalaliDate({ timeZone: clinic.rows[0].time_zone, now });
      } catch {
        fail('CLINIC_TIME_ZONE_UNAVAILABLE', 500);
      }

      let dateJalali;
      try {
        dateJalali = criteria.dateJalali == null || criteria.dateJalali === ''
          ? currentDateJalali : normalizeJalaliDateInput(criteria.dateJalali);
      } catch {
        fail('INVALID_WORKDAY_DATE');
      }
      if (dateJalali > currentDateJalali) fail('WORKDAY_DATE_IN_FUTURE', 409);

      const dayResult = await client.query(
        'SELECT id::text AS id, business_date_jalali::text AS business_date_jalali, state, ' +
        'opened_local_time::text AS opened_local_time, opened_at_utc, ' +
        'closed_local_time::text AS closed_local_time, closed_at_utc, closed_by_label_snapshot, ' +
        'reopened_by_user_id IS NOT NULL AS was_reopened, reopen_reason ' +
        'FROM dr.work_days WHERE business_date_jalali = $1::dr.jalali_date',
        [dateJalali],
      );
      if (dayResult.rowCount > 1) fail('WORKDAY_STATE_CORRUPT', 500);
      const day = dayResult.rowCount === 1 ? dayResult.rows[0] : null;
      const state = day?.state ?? 'not_started';

      let latestSnapshotVersion = 0;
      let totals = [];
      let events = [];
      if (day) {
        const latest = await client.query(
          'SELECT COALESCE(MAX(snapshot_version), 0)::integer AS latest_version ' +
          'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid',
          [day.id],
        );
        latestSnapshotVersion = Number(latest.rows[0]?.latest_version ?? 0);
        if (!Number.isSafeInteger(latestSnapshotVersion) || latestSnapshotVersion < 0) {
          fail('WORKDAY_SNAPSHOT_VERSION_CORRUPT', 500);
        }
        if (state === 'closed' && latestSnapshotVersion < 1) {
          fail('WORKDAY_CLOSE_SNAPSHOT_MISSING', 500);
        }
        if (latestSnapshotVersion > 0) {
          const snapshot = await client.query(
            'SELECT total_code, amount_rial::text AS amount_rial, record_count::text AS record_count, ' +
            'quantity_value::text AS quantity_value, captured_at_utc ' +
            'FROM dr.workday_close_totals WHERE work_day_id = $1::uuid ' +
            'AND snapshot_version = $2::integer ORDER BY total_code',
            [day.id, latestSnapshotVersion],
          );
          totals = (snapshot.rows || []).map((row) => ({
            totalCode: row.total_code,
            amountRial: row.amount_rial == null ? null : String(row.amount_rial),
            recordCount: row.record_count == null ? null : String(row.record_count),
            quantity: row.quantity_value == null ? null : String(row.quantity_value),
            capturedAtUtc: row.captured_at_utc,
          }));
        }
        const history = await client.query(
          'SELECT event_kind, previous_state, new_state, actor_label_snapshot, ' +
          'business_date_jalali::text AS business_date_jalali, local_time::text AS local_time, ' +
          'occurred_at_utc, reason, snapshot_version FROM dr.workday_events ' +
          'WHERE work_day_id = $1::uuid ORDER BY occurred_at_utc DESC, id DESC LIMIT 20',
          [day.id],
        );
        events = (history.rows || []).map((row) => ({
          kind: row.event_kind,
          previousState: row.previous_state,
          newState: row.new_state,
          actorLabel: row.actor_label_snapshot,
          businessDateJalali: row.business_date_jalali,
          localTime: row.local_time,
          occurredAtUtc: row.occurred_at_utc,
          reason: row.reason,
          snapshotVersion: row.snapshot_version,
        }));
      }

      let previewTotals = [];
      if (state !== 'closed') {
        const preview = await client.query(WORKDAY_SNAPSHOT_SQL, [
          dateJalali,
          jalaliToGregorianIsoDate(dateJalali),
          clinic.rows[0].time_zone,
        ]);
        if (!Array.isArray(preview.rows) || preview.rows.length < 1) {
          fail('WORKDAY_SNAPSHOT_UNAVAILABLE', 500);
        }
        previewTotals = serializeWorkdayTotals(preview.rows);
      }

      return {
        workdayId: day?.id ?? null,
        businessDateJalali: day?.business_date_jalali ?? dateJalali,
        isCurrentDate: dateJalali === currentDateJalali,
        state,
        openedLocalTime: day?.opened_local_time ?? null,
        openedAtUtc: day?.opened_at_utc ?? null,
        closedLocalTime: day?.closed_local_time ?? null,
        closedAtUtc: day?.closed_at_utc ?? null,
        closedByLabel: day?.closed_by_label_snapshot ?? null,
        wasReopened: day?.was_reopened === true,
        reopenReason: day?.reopen_reason ?? null,
        latestSnapshotVersion: latestSnapshotVersion > 0 ? latestSnapshotVersion : null,
        totals,
        previewTotals,
        events,
      };
    },
  }));
  return registry;
}
