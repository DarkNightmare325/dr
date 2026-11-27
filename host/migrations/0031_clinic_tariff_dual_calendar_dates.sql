ALTER TABLE dr.clinic_service_tariff_versions
  ADD COLUMN effective_from_gregorian DATE,
  ADD COLUMN effective_to_gregorian DATE;
