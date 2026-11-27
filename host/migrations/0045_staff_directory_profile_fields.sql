-- Complete the minimal staff directory profile without exposing HR identifiers by default.
ALTER TABLE dr.staff_members
  ADD COLUMN mobile TEXT,
  ADD COLUMN end_date_jalali dr.jalali_date,
  ADD COLUMN created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  ADD COLUMN updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  ADD CONSTRAINT staff_end_date_after_start CHECK (
    end_date_jalali IS NULL OR start_date_jalali IS NULL OR end_date_jalali >= start_date_jalali
  );

GRANT SELECT (id, full_name, national_id_normalized, phone, mobile, position_code, status, start_date_jalali, end_date_jalali, notes, created_at_utc, updated_at_utc)
  ON TABLE dr.staff_members TO dr_host_runtime;
GRANT INSERT (id, full_name, national_id_normalized, phone, mobile, position_code, status, start_date_jalali, end_date_jalali, notes, created_by_user_id, created_at_utc, updated_at_utc)
  ON TABLE dr.staff_members TO dr_host_runtime;
GRANT UPDATE (full_name, phone, mobile, position_code, status, start_date_jalali, end_date_jalali, notes, updated_at_utc)
  ON TABLE dr.staff_members TO dr_host_runtime;
