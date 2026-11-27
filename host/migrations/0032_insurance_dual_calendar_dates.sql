-- Persist Gregorian equivalents for internal date arithmetic while Jalali remains the user-facing source.
ALTER TABLE dr.insurance_contracts
  ADD COLUMN effective_from_gregorian DATE,
  ADD COLUMN expiry_date_gregorian DATE;

ALTER TABLE dr.tariff_versions
  ADD COLUMN effective_from_gregorian DATE,
  ADD COLUMN effective_to_gregorian DATE;

ALTER TABLE dr.patient_insurance_referrals
  ADD COLUMN issued_date_gregorian DATE,
  ADD COLUMN expiry_date_gregorian DATE;

GRANT INSERT (effective_from_gregorian, expiry_date_gregorian)
  ON TABLE dr.insurance_contracts TO dr_host_runtime;
GRANT INSERT (effective_from_gregorian, effective_to_gregorian)
  ON TABLE dr.tariff_versions TO dr_host_runtime;
GRANT INSERT (issued_date_gregorian, expiry_date_gregorian)
  ON TABLE dr.patient_insurance_referrals TO dr_host_runtime;

-- Legacy rows are intentionally left nullable until a deterministic backfill is run.
-- New writes populate both representations; NOT NULL/equality constraints follow after backfill.

-- Existing table-level grants are column-scoped; explicitly authorize only the new
-- equivalent-date columns needed by the corresponding INSERT/UPDATE operations.
GRANT INSERT (birth_date_gregorian, registration_date_gregorian)
  ON TABLE dr.patients TO dr_host_runtime;
GRANT UPDATE (birth_date_gregorian)
  ON TABLE dr.patients TO dr_host_runtime;

GRANT INSERT (service_date_gregorian)
  ON TABLE dr.treatment_events TO dr_host_runtime;
GRANT INSERT (service_date_gregorian)
  ON TABLE dr.treatment_clinical_versions TO dr_host_runtime;

GRANT INSERT (effective_from_gregorian, effective_to_gregorian)
  ON TABLE dr.clinic_service_tariff_versions TO dr_host_runtime;

GRANT UPDATE (service_date_gregorian)
  ON TABLE dr.treatment_events TO dr_host_runtime;

GRANT UPDATE (birth_date_gregorian, registration_date_gregorian)
  ON TABLE dr.patients TO dr_host_runtime;
GRANT UPDATE (service_date_gregorian)
  ON TABLE dr.treatment_events, dr.treatment_clinical_versions TO dr_host_runtime;
GRANT UPDATE (effective_from_gregorian, effective_to_gregorian)
  ON TABLE dr.clinic_service_tariff_versions, dr.tariff_versions TO dr_host_runtime;
GRANT UPDATE (effective_from_gregorian, expiry_date_gregorian)
  ON TABLE dr.insurance_contracts TO dr_host_runtime;
GRANT UPDATE (issued_date_gregorian, expiry_date_gregorian)
  ON TABLE dr.patient_insurance_referrals TO dr_host_runtime;
