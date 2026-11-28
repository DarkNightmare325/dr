-- Manager-controlled clinic-wide appointment working hours and dated exceptions.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES (
  'appointment.schedule_policy.update',
  'تنظیم ساعت کاری نوبت‌دهی و استثناهای تاریخ‌دار — Manager-only update of clinic weekly working hours and dated appointment schedule exceptions.',
  FALSE,
  'v0.3'
)
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.appointment_schedule_policy (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  updated_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.appointment_weekly_schedule (
  weekday SMALLINT PRIMARY KEY CHECK (weekday BETWEEN 0 AND 6),
  is_open BOOLEAN NOT NULL,
  updated_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.appointment_weekly_hours (
  weekday SMALLINT NOT NULL REFERENCES dr.appointment_weekly_schedule(weekday) ON DELETE CASCADE,
  opens_at TIME NOT NULL,
  closes_at TIME NOT NULL,
  PRIMARY KEY (weekday, opens_at),
  CHECK (opens_at < closes_at)
);

CREATE TABLE dr.appointment_schedule_exceptions (
  id UUID PRIMARY KEY,
  exception_date_jalali dr.jalali_date NOT NULL UNIQUE,
  exception_date_gregorian DATE NOT NULL UNIQUE,
  mode TEXT NOT NULL CHECK (mode IN ('closed','open')),
  reason TEXT NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  updated_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE dr.appointment_schedule_exception_hours (
  exception_id UUID NOT NULL REFERENCES dr.appointment_schedule_exceptions(id) ON DELETE CASCADE,
  opens_at TIME NOT NULL,
  closes_at TIME NOT NULL,
  PRIMARY KEY (exception_id, opens_at),
  CHECK (opens_at < closes_at)
);

CREATE INDEX appointment_schedule_exceptions_gregorian_idx
  ON dr.appointment_schedule_exceptions(exception_date_gregorian);

REVOKE ALL PRIVILEGES ON TABLE
  dr.appointment_schedule_policy,
  dr.appointment_weekly_schedule,
  dr.appointment_weekly_hours,
  dr.appointment_schedule_exceptions,
  dr.appointment_schedule_exception_hours
FROM PUBLIC, dr_host_runtime;

GRANT SELECT, INSERT, UPDATE ON TABLE dr.appointment_schedule_policy TO dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE dr.appointment_weekly_schedule TO dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE dr.appointment_weekly_hours TO dr_host_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE dr.appointment_schedule_exceptions TO dr_host_runtime;
GRANT SELECT, INSERT, DELETE ON TABLE dr.appointment_schedule_exception_hours TO dr_host_runtime;
