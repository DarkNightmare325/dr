-- Immutable correction events for approved staff shifts.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('staff.shift.correct', 'اصلاح ثبت اشتباه شیفت با ابطال مستند و ثبت مجدد — Correct a shift through an audited void and replacement.', TRUE, 'v0.8')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.staff_shift_void_events (
  id UUID PRIMARY KEY,
  shift_id UUID NOT NULL UNIQUE REFERENCES dr.staff_shifts(id) ON DELETE RESTRICT,
  void_reason TEXT NOT NULL CHECK (length(btrim(void_reason)) BETWEEN 3 AND 1000),
  voided_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  voided_by_label_snapshot TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX staff_shift_void_events_created_idx ON dr.staff_shift_void_events (created_at_utc DESC);

CREATE TRIGGER staff_shift_void_events_append_only
  BEFORE UPDATE OR DELETE ON dr.staff_shift_void_events
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_payroll_history_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.staff_shift_void_events FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.staff_shift_void_events TO dr_host_runtime;
