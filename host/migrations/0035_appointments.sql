-- Appointment scheduling, prospective bookings, status/follow-up history and soft archive.
CREATE TABLE dr.appointments (
  id UUID PRIMARY KEY,
  patient_id UUID REFERENCES dr.patients(id) ON DELETE RESTRICT,
  prospect_name_snapshot TEXT,
  prospect_phone_snapshot TEXT,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  appointment_date_jalali dr.jalali_date NOT NULL,
  appointment_date_gregorian DATE NOT NULL,
  start_time_local TIME NOT NULL,
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes BETWEEN 5 AND 1440),
  status TEXT NOT NULL DEFAULT 'scheduled'
    CHECK (status IN ('scheduled','confirmed','arrived','completed','cancelled','no_show')),
  follow_up_text TEXT,
  follow_up_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  reason TEXT,
  estimated_amount_rial BIGINT CHECK (estimated_amount_rial IS NULL OR estimated_amount_rial >= 0),
  cancellation_reason TEXT,
  created_by_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT NOT NULL CHECK (length(btrim(creator_label_snapshot)) BETWEEN 1 AND 160),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  archived_at_utc TIMESTAMPTZ,
  archived_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  CHECK (patient_id IS NOT NULL OR (prospect_name_snapshot IS NOT NULL AND length(btrim(prospect_name_snapshot)) BETWEEN 1 AND 160)),
  CHECK (prospect_name_snapshot IS NULL OR length(btrim(prospect_name_snapshot)) BETWEEN 1 AND 160),
  CHECK (prospect_phone_snapshot IS NULL OR length(prospect_phone_snapshot) <= 40),
  CHECK (follow_up_text IS NULL OR length(follow_up_text) <= 2000),
  CHECK (reason IS NULL OR length(reason) <= 2000),
  CHECK (cancellation_reason IS NULL OR length(cancellation_reason) BETWEEN 3 AND 500),
  CHECK ((archived_at_utc IS NULL) = (archived_by_user_id IS NULL)),
  CHECK ((status = 'cancelled') = (cancellation_reason IS NOT NULL))
);

CREATE INDEX appointments_schedule_doctor_date_idx
  ON dr.appointments (doctor_staff_id, appointment_date_gregorian, start_time_local, id)
  WHERE archived_at_utc IS NULL AND status NOT IN ('cancelled','no_show','completed');
CREATE INDEX appointments_schedule_patient_date_idx
  ON dr.appointments (patient_id, appointment_date_gregorian DESC, start_time_local DESC)
  WHERE patient_id IS NOT NULL;
CREATE INDEX appointments_schedule_date_idx
  ON dr.appointments (appointment_date_gregorian, start_time_local, id)
  WHERE archived_at_utc IS NULL;

CREATE TABLE dr.appointment_events (
  id UUID PRIMARY KEY,
  appointment_id UUID NOT NULL REFERENCES dr.appointments(id) ON DELETE RESTRICT,
  event_kind TEXT NOT NULL CHECK (event_kind IN
    ('created','rescheduled','details_updated','status_changed','cancelled','archived','patient_linked')),
  previous_date_jalali dr.jalali_date,
  previous_start_time TIME,
  new_date_jalali dr.jalali_date,
  new_start_time TIME,
  previous_status TEXT,
  new_status TEXT,
  linked_patient_id UUID REFERENCES dr.patients(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  actor_label_snapshot TEXT NOT NULL CHECK (length(btrim(actor_label_snapshot)) BETWEEN 1 AND 160),
  reason TEXT,
  change_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(change_snapshot) = 'object'),
  occurred_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CHECK (reason IS NULL OR length(reason) <= 500),
  CHECK (pg_column_size(change_snapshot) <= 8192)
);

CREATE INDEX appointment_events_appointment_time_idx
  ON dr.appointment_events (appointment_id, occurred_at_utc DESC, id);

CREATE FUNCTION dr.prevent_appointment_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $function$
BEGIN
  RAISE EXCEPTION 'Appointment events are append-only.' USING ERRCODE = '55000';
END;
$function$;
REVOKE ALL ON FUNCTION dr.prevent_appointment_event_mutation() FROM PUBLIC;
CREATE TRIGGER appointment_events_append_only
  BEFORE UPDATE OR DELETE ON dr.appointment_events
  FOR EACH ROW EXECUTE FUNCTION dr.prevent_appointment_event_mutation();

REVOKE ALL PRIVILEGES ON TABLE dr.appointments, dr.appointment_events FROM PUBLIC, dr_host_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE dr.appointments TO dr_host_runtime;
GRANT SELECT, INSERT ON TABLE dr.appointment_events TO dr_host_runtime;
GRANT USAGE ON TYPE dr.jalali_date TO dr_host_runtime;
