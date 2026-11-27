-- Relational tooth-surface state; no clinical or financial JSON payloads.
CREATE TABLE dr.patient_dental_chart_surfaces (
  patient_id UUID NOT NULL REFERENCES dr.patients(id) ON DELETE RESTRICT,
  tooth_number SMALLINT NOT NULL,
  surface_code TEXT NOT NULL,
  surface_state TEXT NOT NULL,
  last_changed_by_user_id UUID REFERENCES dr.users(user_id) ON DELETE RESTRICT,
  last_changed_at_utc TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (patient_id, tooth_number, surface_code),
  CONSTRAINT patient_dental_chart_tooth_fdi CHECK (
    (tooth_number BETWEEN 11 AND 18) OR (tooth_number BETWEEN 21 AND 28) OR
    (tooth_number BETWEEN 31 AND 38) OR (tooth_number BETWEEN 41 AND 48) OR
    (tooth_number BETWEEN 51 AND 55) OR (tooth_number BETWEEN 61 AND 65) OR
    (tooth_number BETWEEN 71 AND 75) OR (tooth_number BETWEEN 81 AND 85)
  ),
  CONSTRAINT patient_dental_chart_surface_code CHECK (
    surface_code IN ('M', 'D', 'B', 'L', 'O', 'I')
  ),
  CONSTRAINT patient_dental_chart_surface_position CHECK (
    (surface_code = 'O' AND tooth_number % 10 BETWEEN 4 AND 8) OR
    (surface_code = 'I' AND tooth_number % 10 BETWEEN 1 AND 3) OR
    (surface_code IN ('M', 'D', 'B', 'L'))
  ),
  CONSTRAINT patient_dental_chart_surface_state CHECK (
    surface_state IN ('sound', 'caries', 'restored', 'missing', 'sealed', 'planned', 'treated', 'fractured', 'extracted')
  )
);

CREATE INDEX patient_dental_chart_patient_tooth_idx
  ON dr.patient_dental_chart_surfaces (patient_id, tooth_number);

REVOKE ALL PRIVILEGES ON TABLE dr.patient_dental_chart_surfaces FROM PUBLIC, dr_host_runtime;
GRANT SELECT ON TABLE dr.patient_dental_chart_surfaces TO dr_host_runtime;
GRANT INSERT (patient_id, tooth_number, surface_code, surface_state, last_changed_by_user_id, last_changed_at_utc)
  ON TABLE dr.patient_dental_chart_surfaces TO dr_host_runtime;
GRANT UPDATE (surface_state, last_changed_by_user_id, last_changed_at_utc)
  ON TABLE dr.patient_dental_chart_surfaces TO dr_host_runtime;
