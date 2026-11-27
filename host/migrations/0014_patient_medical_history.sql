-- Medical history is isolated from demographic and financial patient projections.
CREATE TABLE dr.patient_medical_history (
  patient_id UUID PRIMARY KEY REFERENCES dr.patients(id) ON DELETE RESTRICT,
  allergies JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (CASE WHEN jsonb_typeof(allergies) = 'array' THEN jsonb_array_length(allergies) <= 100 ELSE FALSE END),
  chronic_conditions JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (CASE WHEN jsonb_typeof(chronic_conditions) = 'array' THEN jsonb_array_length(chronic_conditions) <= 100 ELSE FALSE END),
  medications JSONB NOT NULL DEFAULT '[]'::jsonb
    CHECK (CASE WHEN jsonb_typeof(medications) = 'array' THEN jsonb_array_length(medications) <= 100 ELSE FALSE END),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 8000),
  updated_by UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  updated_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT patient_medical_history_allergies_objects CHECK (
    NOT jsonb_path_exists(allergies, '$[*] ? (@.type() != "string")')
  ),
  CONSTRAINT patient_medical_history_conditions_objects CHECK (
    NOT jsonb_path_exists(chronic_conditions, '$[*] ? (@.type() != "string")')
  ),
  CONSTRAINT patient_medical_history_medications_objects CHECK (
    NOT jsonb_path_exists(medications, '$[*] ? (@.type() != "string")')
  )
);

REVOKE ALL PRIVILEGES ON TABLE dr.patient_medical_history FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.patient_medical_history TO dr_host_runtime;
GRANT INSERT (patient_id, allergies, chronic_conditions, medications, notes, updated_by, updated_at_utc)
ON TABLE dr.patient_medical_history TO dr_host_runtime;
GRANT UPDATE (allergies, chronic_conditions, medications, notes, updated_by, updated_at_utc)
ON TABLE dr.patient_medical_history TO dr_host_runtime;
