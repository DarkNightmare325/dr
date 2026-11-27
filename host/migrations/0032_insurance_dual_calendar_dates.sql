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

ALTER TABLE dr.insurance_contracts
  ADD CONSTRAINT insurance_contract_dates_match
  CHECK (
    (effective_from_jalali IS NULL) = (effective_from_gregorian IS NULL)
    AND (expiry_date_jalali IS NULL) = (expiry_date_gregorian IS NULL)
    AND (effective_from_gregorian IS NULL OR expiry_date_gregorian IS NULL
      OR expiry_date_gregorian >= effective_from_gregorian)
  );

ALTER TABLE dr.tariff_versions
  ADD CONSTRAINT tariff_version_dates_match
  CHECK (
    (effective_from_jalali IS NULL) = (effective_from_gregorian IS NULL)
    AND (effective_to_jalali IS NULL) = (effective_to_gregorian IS NULL)
    AND (effective_from_gregorian IS NULL OR effective_to_gregorian IS NULL
      OR effective_to_gregorian >= effective_from_gregorian)
  );

ALTER TABLE dr.patient_insurance_referrals
  ADD CONSTRAINT patient_referral_dates_match
  CHECK (
    (issued_date_jalali IS NULL) = (issued_date_gregorian IS NULL)
    AND (expiry_date_jalali IS NULL) = (expiry_date_gregorian IS NULL)
    AND (issued_date_gregorian IS NULL OR expiry_date_gregorian IS NULL
      OR expiry_date_gregorian >= issued_date_gregorian)
  );
