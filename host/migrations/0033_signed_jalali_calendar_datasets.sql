-- Signed, versioned annual Jalali calendar datasets. Events are immutable per dataset revision.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version) VALUES
('calendar.events.view', 'مشاهده تعطیلات و مناسبت‌های تقویم شمسی — View Jalali calendar events.', TRUE, 'v0.7'),
('calendar.dataset.refresh', 'دریافت و به‌روزرسانی تقویم رسمی شمسی — Download and install a signed annual calendar.', FALSE, 'v0.7')
ON CONFLICT (permission_id) DO NOTHING;

CREATE TABLE dr.calendar_dataset_versions (
  id UUID PRIMARY KEY,
  calendar_year INTEGER NOT NULL CHECK (calendar_year BETWEEN 1 AND 3177),
  revision TEXT NOT NULL CHECK (length(revision) BETWEEN 1 AND 64),
  published_at_utc TIMESTAMPTZ NOT NULL,
  installed_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  installed_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  source_url TEXT NOT NULL CHECK (length(source_url) BETWEEN 1 AND 2048),
  event_count INTEGER NOT NULL CHECK (event_count BETWEEN 0 AND 1000),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (calendar_year, revision)
);
CREATE UNIQUE INDEX calendar_one_active_dataset_per_year
  ON dr.calendar_dataset_versions(calendar_year) WHERE is_active = TRUE;

CREATE TABLE dr.calendar_events (
  dataset_version_id UUID NOT NULL REFERENCES dr.calendar_dataset_versions(id) ON DELETE RESTRICT,
  event_date_jalali dr.jalali_date NOT NULL,
  event_date_gregorian DATE NOT NULL,
  title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 180),
  event_type TEXT NOT NULL CHECK (event_type IN ('official_holiday','occasion','school_holiday')),
  PRIMARY KEY (dataset_version_id, event_date_jalali, title)
);
CREATE INDEX calendar_events_date_gregorian_idx
  ON dr.calendar_events(event_date_gregorian, dataset_version_id);

REVOKE ALL PRIVILEGES ON TABLE dr.calendar_dataset_versions, dr.calendar_events FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.calendar_dataset_versions, dr.calendar_events TO dr_host_runtime;
GRANT INSERT (id, calendar_year, revision, published_at_utc, installed_by_user_id, source_url, event_count, is_active)
  ON TABLE dr.calendar_dataset_versions TO dr_host_runtime;
GRANT UPDATE (is_active) ON TABLE dr.calendar_dataset_versions TO dr_host_runtime;
GRANT INSERT (dataset_version_id, event_date_jalali, event_date_gregorian, title, event_type)
  ON TABLE dr.calendar_events TO dr_host_runtime;
