-- Authoritative clinic-local workday state, append-only transition history and typed close snapshots.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES
  ('workday.close', 'بستن روز کاری و ثبت جمع‌بندی قطعی — Close the current clinic-local workday and capture authoritative totals.', FALSE, 'v1.0'),
  ('workday.reopen', 'بازگشایی روز کاری بسته‌شده با علت — Reopen the current clinic-local workday with a mandatory reason.', FALSE, 'v1.0')
ON CONFLICT (permission_id) DO UPDATE SET assignable = FALSE;

CREATE TABLE dr.work_days (
  id UUID PRIMARY KEY,
  business_date_jalali dr.jalali_date NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('open','closed')),
  opened_local_time TIME NOT NULL,
  opened_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  opened_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  closed_local_time TIME,
  closed_at_utc TIMESTAMPTZ,
  closed_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  closed_by_label_snapshot TEXT CHECK (
    closed_by_label_snapshot IS NULL OR length(btrim(closed_by_label_snapshot)) BETWEEN 1 AND 160
  ),
  reopened_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reopen_reason TEXT CHECK (reopen_reason IS NULL OR length(btrim(reopen_reason)) BETWEEN 3 AND 500),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK ((closed_at_utc IS NULL) = (closed_by_user_id IS NULL)),
  CHECK ((reopened_by_user_id IS NULL) = (reopen_reason IS NULL))
);
CREATE INDEX work_days_state_date_idx
  ON dr.work_days (state, business_date_jalali DESC);

CREATE TABLE dr.workday_events (
  id UUID PRIMARY KEY,
  work_day_id UUID NOT NULL REFERENCES dr.work_days(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('system_opened','closed','reopened')),
  previous_state TEXT CHECK (previous_state IS NULL OR previous_state IN ('open','closed')),
  new_state TEXT NOT NULL CHECK (new_state IN ('open','closed')),
  actor_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT NOT NULL CHECK (length(btrim(actor_label_snapshot)) BETWEEN 1 AND 160),
  occurred_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  business_date_jalali dr.jalali_date NOT NULL,
  local_time TIME NOT NULL,
  reason TEXT CHECK (reason IS NULL OR length(btrim(reason)) BETWEEN 3 AND 500),
  snapshot_version INTEGER CHECK (snapshot_version IS NULL OR snapshot_version > 0),
  CHECK (
    (event_kind = 'system_opened' AND previous_state IS NULL AND new_state = 'open' AND actor_user_id IS NULL AND reason IS NULL AND snapshot_version IS NULL)
    OR (event_kind = 'closed' AND previous_state = 'open' AND new_state = 'closed' AND actor_user_id IS NOT NULL AND reason IS NULL AND snapshot_version IS NOT NULL)
    OR (event_kind = 'reopened' AND previous_state = 'closed' AND new_state = 'open' AND actor_user_id IS NOT NULL AND reason IS NOT NULL AND snapshot_version IS NOT NULL)
  )
);
CREATE INDEX workday_events_workday_time_idx
  ON dr.workday_events (work_day_id, occurred_at_utc DESC, id);

CREATE TABLE dr.workday_close_totals (
  work_day_id UUID NOT NULL REFERENCES dr.work_days(id) ON DELETE RESTRICT,
  snapshot_version INTEGER NOT NULL CHECK (snapshot_version > 0),
  total_code TEXT NOT NULL CHECK (total_code ~ '^[a-z][a-z0-9_]{1,63}$'),
  amount_rial BIGINT,
  record_count BIGINT CHECK (record_count IS NULL OR record_count >= 0),
  quantity_value NUMERIC(24,3),
  captured_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (work_day_id, snapshot_version, total_code),
  CHECK (amount_rial IS NULL OR amount_rial >= 0),
  CHECK (quantity_value IS NULL OR quantity_value >= 0),
  CHECK (amount_rial IS NOT NULL OR record_count IS NOT NULL OR quantity_value IS NOT NULL)
);
CREATE INDEX workday_close_totals_version_idx
  ON dr.workday_close_totals (work_day_id, snapshot_version);

CREATE FUNCTION dr.prevent_workday_history_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Workday events and close snapshots are append-only.'
    USING ERRCODE = '55000';
END;
$$;
REVOKE ALL ON FUNCTION dr.prevent_workday_history_mutation() FROM PUBLIC;
CREATE TRIGGER workday_events_append_only
  BEFORE UPDATE OR DELETE ON dr.workday_events
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_workday_history_mutation();
CREATE TRIGGER workday_close_totals_append_only
  BEFORE UPDATE OR DELETE ON dr.workday_close_totals
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_workday_history_mutation();

REVOKE ALL PRIVILEGES ON TABLE
  dr.work_days, dr.workday_events, dr.workday_close_totals
FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.work_days TO dr_host_runtime;
GRANT UPDATE (
  state, closed_local_time, closed_at_utc, closed_by_user_id,
  closed_by_label_snapshot, reopened_by_user_id, reopen_reason, updated_at_utc
) ON TABLE dr.work_days TO dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.workday_events TO dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.workday_close_totals TO dr_host_runtime;
GRANT USAGE ON TYPE dr.jalali_date TO dr_host_runtime;
