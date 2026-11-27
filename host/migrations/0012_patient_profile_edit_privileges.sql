-- Enable controlled demographic edits through the authorized Host command only.
-- National identity remains unique; no direct application-level table grants are added.
GRANT UPDATE (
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
  notes,
  updated_at_utc
) ON TABLE dr.patients TO dr_host_runtime;
