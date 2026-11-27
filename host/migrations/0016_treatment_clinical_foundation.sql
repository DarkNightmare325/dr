-- Clinical treatment records are separated from all financial projections.
CREATE TABLE dr.treatment_events (
  id UUID PRIMARY KEY,
  patient_id UUID NOT NULL REFERENCES dr.patients(id) ON DELETE RESTRICT,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  assistant_staff_id UUID REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  performed_service_code TEXT NOT NULL CHECK (length(btrim(performed_service_code)) BETWEEN 1 AND 80),
  performed_service_name_snapshot TEXT NOT NULL CHECK (length(btrim(performed_service_name_snapshot)) BETWEEN 1 AND 240),
  service_date_jalali dr.jalali_date NOT NULL,
  local_time TIME,
  treatment_mode TEXT NOT NULL CHECK (treatment_mode IN ('A', 'B', 'C', 'D')),
  is_free_by_zero_franchise BOOLEAN NOT NULL DEFAULT FALSE,
  insurer_id UUID,
  referral_id UUID,
  insurer_name_snapshot TEXT,
  referral_number_snapshot TEXT,
  policy_number_snapshot TEXT,
  referral_expiry_snapshot dr.jalali_date,
  clinical_notes TEXT CHECK (clinical_notes IS NULL OR length(clinical_notes) <= 8000),
  hidden_from_reception BOOLEAN NOT NULL DEFAULT FALSE,
  created_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  creator_label_snapshot TEXT,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  status TEXT NOT NULL DEFAULT 'performed' CHECK (status IN ('performed', 'cancelled')),
  current_clinical_version INTEGER NOT NULL DEFAULT 1 CHECK (current_clinical_version > 0),
  CONSTRAINT treatment_mode_d_is_hidden CHECK (treatment_mode <> 'D' OR hidden_from_reception = TRUE)
);

CREATE INDEX treatment_events_patient_date_idx
  ON dr.treatment_events (patient_id, service_date_jalali DESC, created_at_utc DESC);
CREATE INDEX treatment_events_date_idx
  ON dr.treatment_events (service_date_jalali DESC, created_at_utc DESC);

CREATE TABLE dr.treatment_surfaces (
  treatment_id UUID NOT NULL REFERENCES dr.treatment_events(id) ON DELETE RESTRICT,
  tooth_number SMALLINT NOT NULL,
  surface_code TEXT NOT NULL,
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (treatment_id, tooth_number, surface_code),
  CONSTRAINT treatment_surface_tooth_fdi CHECK (
    (tooth_number BETWEEN 11 AND 18) OR (tooth_number BETWEEN 21 AND 28) OR
    (tooth_number BETWEEN 31 AND 38) OR (tooth_number BETWEEN 41 AND 48) OR
    (tooth_number BETWEEN 51 AND 55) OR (tooth_number BETWEEN 61 AND 65) OR
    (tooth_number BETWEEN 71 AND 75) OR (tooth_number BETWEEN 81 AND 85)
  ),
  CONSTRAINT treatment_surface_code CHECK (
    (surface_code IN ('M', 'D', 'B', 'L')) OR
    (surface_code = 'O' AND tooth_number % 10 BETWEEN 4 AND 8) OR
    (surface_code = 'I' AND tooth_number % 10 BETWEEN 1 AND 3)
  )
);

CREATE TABLE dr.treatment_clinical_versions (
  id UUID PRIMARY KEY,
  treatment_id UUID NOT NULL REFERENCES dr.treatment_events(id) ON DELETE RESTRICT,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  performed_service_code TEXT NOT NULL,
  performed_service_name TEXT NOT NULL,
  doctor_staff_id UUID NOT NULL REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  assistant_staff_id UUID REFERENCES dr.staff_members(id) ON DELETE RESTRICT,
  service_date_jalali dr.jalali_date NOT NULL,
  local_time TIME,
  clinical_notes TEXT,
  changed_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  change_reason TEXT NOT NULL CHECK (length(btrim(change_reason)) BETWEEN 3 AND 500),
  created_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (treatment_id, version_number)
);
CREATE UNIQUE INDEX treatment_clinical_one_current_idx
  ON dr.treatment_clinical_versions (treatment_id) WHERE is_current = TRUE;

REVOKE ALL PRIVILEGES ON TABLE dr.treatment_events, dr.treatment_surfaces, dr.treatment_clinical_versions
  FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.treatment_events, dr.treatment_surfaces, dr.treatment_clinical_versions
  TO dr_host_runtime;
GRANT INSERT (
  id, patient_id, doctor_staff_id, assistant_staff_id, performed_service_code,
  performed_service_name_snapshot, service_date_jalali, local_time, treatment_mode,
  is_free_by_zero_franchise, insurer_id, referral_id, insurer_name_snapshot,
  referral_number_snapshot, policy_number_snapshot, referral_expiry_snapshot,
  clinical_notes, hidden_from_reception, created_by_user_id, creator_label_snapshot,
  created_at_utc, status, current_clinical_version
) ON TABLE dr.treatment_events TO dr_host_runtime;
GRANT INSERT (treatment_id, tooth_number, surface_code, created_at_utc)
  ON TABLE dr.treatment_surfaces TO dr_host_runtime;
GRANT INSERT (
  id, treatment_id, version_number, performed_service_code, performed_service_name,
  doctor_staff_id, assistant_staff_id, service_date_jalali, local_time,
  clinical_notes, changed_by_user_id, change_reason, created_at_utc, is_current
) ON TABLE dr.treatment_clinical_versions TO dr_host_runtime;
