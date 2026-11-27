-- Clinical corrections are append-versioned; financial fields remain untouched.
GRANT UPDATE (
  doctor_staff_id, assistant_staff_id, performed_service_code,
  performed_service_name_snapshot, service_date_jalali, local_time,
  clinical_notes, current_clinical_version
) ON TABLE dr.treatment_events TO dr_host_runtime;
GRANT UPDATE (is_current) ON TABLE dr.treatment_clinical_versions TO dr_host_runtime;
