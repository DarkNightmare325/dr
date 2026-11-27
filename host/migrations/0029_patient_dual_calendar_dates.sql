-- Keep Jalali dates for clinic workflows and persist their exact Gregorian civil-date equivalents.
ALTER TABLE dr.patients
  ADD COLUMN birth_date_gregorian DATE,
  ADD COLUMN registration_date_gregorian DATE;
