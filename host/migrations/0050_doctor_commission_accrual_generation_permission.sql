INSERT INTO dr.permission_catalogue (permission_id, description, assignable, catalogue_version)
VALUES ('payroll.doctor.commission.accrual.generate',
  'محاسبه و ثبت کارکرد پورسانت پزشکان برای دوره شمسی — Generate idempotent doctor commission accruals.',
  TRUE, 'v0.9')
ON CONFLICT (permission_id) DO NOTHING;
