-- Manager-only doctor performance reporting across a caller-selected Jalali date range.
INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('report.doctor.performance.view', 'گزارش جامع عملکرد و دریافتی پزشک در بازه شمسی انتخابی', TRUE, 'v0.6')
ON CONFLICT (permission_id) DO NOTHING;

GRANT SELECT (
  id, patient_id, doctor_staff_id, performed_service_name_snapshot,
  service_date_jalali, service_date_gregorian, status, treatment_mode
) ON TABLE dr.treatment_events TO dr_host_runtime;
GRANT SELECT (id, full_name, status) ON TABLE dr.staff_members TO dr_host_runtime;
GRANT SELECT ON TABLE dr.finance_ledger_entries, dr.finance_payment_allocations,
  dr.insurer_settlements, dr.insurer_settlement_allocations TO dr_host_runtime;
