-- Allow the Runtime role to create a patient through the typed Host command only.
-- Existing patient reads remain column-scoped; profile updates and deletes stay denied.
GRANT SELECT (time_zone) ON TABLE dr.clinic_instance TO dr_host_runtime;

GRANT INSERT (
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
  notes
) ON TABLE dr.patients TO dr_host_runtime;
