INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('payroll.doctor.commission.view', 'مشاهده کارکرد و تسویه پورسانت پزشکان — View doctor commission accruals and settlements.', TRUE, 'v0.9')
ON CONFLICT (permission_id) DO NOTHING;

GRANT SELECT ON TABLE dr.doctor_commission_rate_history, dr.doctor_commission_accruals,
  dr.doctor_commission_payments, dr.doctor_commission_payment_allocations TO dr_host_runtime;
