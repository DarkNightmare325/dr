-- The startup dual-calendar backfill runs with the restricted Runtime role.
-- Its UPDATE statements check each target Gregorian value with "IS NULL"; PostgreSQL
-- requires SELECT on a column referenced by that predicate in addition to UPDATE.
-- Expose only the equivalent-date columns, never whole patient/clinical tables.
GRANT SELECT (birth_date_gregorian, registration_date_gregorian)
  ON TABLE dr.patients TO dr_host_runtime;
GRANT SELECT (service_date_gregorian, referral_expiry_snapshot_gregorian)
  ON TABLE dr.treatment_events TO dr_host_runtime;
GRANT SELECT (service_date_gregorian)
  ON TABLE dr.treatment_clinical_versions TO dr_host_runtime;
GRANT SELECT (effective_from_gregorian, effective_to_gregorian)
  ON TABLE dr.clinic_service_tariff_versions TO dr_host_runtime;
GRANT SELECT (effective_from_gregorian, expiry_date_gregorian)
  ON TABLE dr.insurance_contracts TO dr_host_runtime;
GRANT SELECT (effective_from_gregorian, effective_to_gregorian)
  ON TABLE dr.tariff_versions TO dr_host_runtime;
GRANT SELECT (issued_date_gregorian, expiry_date_gregorian)
  ON TABLE dr.patient_insurance_referrals TO dr_host_runtime;
