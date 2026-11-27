-- Permit the exact patient.profile.view Host query to read demographic profile columns.
-- Clinical, financial, appointment and Mode-D records remain separate resources/permissions.
GRANT SELECT (
  id,
  file_number,
  national_id_normalized,
  first_name,
  last_name,
  father_name,
  birth_date_jalali,
  gender,
  phone,
  mobile,
  address,
  organization_name,
  job,
  education,
  marital_status,
  acquaintance,
  referrer,
  primary_doctor_id,
  imaging_handed_to_reception,
  registration_date_jalali,
  is_active,
  notes
) ON TABLE dr.patients TO dr_host_runtime;
